import {
  type Clock,
  type Kept,
  type Listener,
  openClient,
  type Socket,
} from "@sanguine.build/client";
import type { Core } from "@sanguine.build/core";
import type { Peer, Seat } from "@sanguine.build/room";

import { cardsIn, lastWeek, setWeek } from "./cards.ts";

export type Agent = {
  /**
   * Moves every card one week later, and says at the end how many it moved: none when a card still
   * has its week. There is no answer while it works for somebody else. After a failure nobody
   * knows the number, because the room can still save the last change.
   */
  ask: () => Promise<number | "failed"> | undefined;
  close: () => void;
};

type Place = {
  join: (peer: Pick<Peer, "send" | "close">) => Seat;
  openCore: () => Promise<Core>;
  clock: Clock;
  pauseMs: number;
  waitMs: number;
  report: (problem: Error) => void;
};

/**
 * A scripted agent on the client that we ship, inside the server. Its device is this process, so a
 * kill ends its work. Only a person starts it again.
 */
export function openAgent({ join, openCore, clock, pauseMs, waitMs, report }: Place): Agent {
  const stopped = new AbortController();
  let isWorking = false;

  function connect({ opened, received, closed }: Listener): Socket {
    const seat = join({
      send: (message) => {
        queueMicrotask(() => {
          received(message);
        });
      },
      close: () => {
        queueMicrotask(closed);
      },
    });

    queueMicrotask(opened);

    return { send: seat.receive, close: seat.leave };
  }

  async function work(moved: () => void): Promise<void> {
    let kept: Kept | undefined;
    let changed = Promise.withResolvers<void>();

    const wake = () => {
      changed.resolve();
      changed = Promise.withResolvers();
    };

    const client = await openClient(
      {
        ...{ openCore, clock, connect, report, random: Math.random },
        device: {
          load: async () => kept,
          keep: async (next) => {
            kept = next;
          },
        },
        digest: async (content) =>
          new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
      },
      wake,
    );

    const until = async (isTrue: () => boolean): Promise<void> => {
      const over = new AbortController();
      let isLate = false;

      void clock.sleep(waitMs, over.signal).then(() => {
        isLate = true;
        wake();
      });

      while (!stopped.signal.aborted && !isTrue()) {
        if (isLate) {
          throw new Error(`the agent stops, because the server did not answer for ${waitMs} ms`);
        }

        await changed.promise;
      }

      over.abort();
    };

    async function save(id: string, week: number): Promise<void> {
      await client.add({ kind: "changes", changes: [setWeek(id, week)] });
      await until(() =>
        client
          .picture()
          .list.every((item) =>
            item.state === "saved" ? item.position !== undefined : item.state !== "waiting",
          ),
      );

      for (const { key, state } of client.picture().list) {
        if (state !== "saved" && !stopped.signal.aborted) {
          throw new Error(`the agent stops, because a change of ${id} ended as ${state}`);
        }

        await client.seen(key);
      }
    }

    stopped.signal.addEventListener("abort", wake, { once: true });

    try {
      await until(() => client.picture().connection === "live");

      const cards = cardsIn(client.picture());

      if (cards.some(({ isPlanned }) => isPlanned)) {
        return;
      }

      for (const { id } of cards) {
        const card = cardsIn(client.picture()).find((each) => each.id === id);

        if (stopped.signal.aborted || card === undefined) {
          return;
        }

        if (card.week < lastWeek) {
          await save(id, card.week + 1);
          moved();
          await clock.sleep(pauseMs, stopped.signal);
        }
      }
    } finally {
      stopped.signal.removeEventListener("abort", wake);
      await client.close();
    }
  }

  return {
    ask: () => {
      if (isWorking || stopped.signal.aborted) {
        return undefined;
      }

      let count = 0;

      isWorking = true;

      return work(() => {
        count += 1;
      })
        .then(() => count)
        .catch((error: unknown) => {
          report(new Error("the agent did not finish", { cause: error }));

          return "failed" as const;
        })
        .finally(() => {
          isWorking = false;
        });
    },
    close: () => {
      stopped.abort();
    },
  };
}
