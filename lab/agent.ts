import {
  type Clock,
  type Kept,
  type Listener,
  openClient,
  type Socket,
  type Work,
} from "@sanguine.build/client";
import type { Core } from "@sanguine.build/core";
import { RefusalReason } from "@sanguine.build/proto/v1";
import type { Peer, Seat } from "@sanguine.build/room";

import { cardsIn, lastWeek, setWeek } from "./cards.ts";

export type Agent = {
  /**
   * Moves every card one week later, and says at the end how many it moved: none when a card still
   * has its week. There is no answer while it works for somebody else. A restore ends the run
   * without a count. After a failure the room can still save the last change.
   */
  ask: () => Promise<number | "restored" | "failed"> | undefined;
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

  async function work(): Promise<number | "restored"> {
    let count = 0;
    let kept: Kept | undefined;
    let changed = Promise.withResolvers<void>();

    const wake = () => {
      changed.resolve();
      changed = Promise.withResolvers();
    };

    const client = await openClient(
      {
        ...{ openCore, clock, connect, report, random: Math.random },
        newName: () => crypto.getRandomValues(new Uint8Array(16)),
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

    async function save(
      what: string,
      asked: Work,
      runOf: ReturnType<typeof client.announced>,
    ): Promise<number | "changed" | undefined> {
      const key = await client.add(asked, undefined, runOf);
      const find = () => client.picture().list.find((item) => item.key === key);

      await until(() => {
        if (client.announced() !== runOf) {
          return true;
        }

        const item = find();

        return item?.state === "saved" ? item.position !== undefined : item?.state !== "waiting";
      });

      if (client.announced() !== runOf) {
        return undefined;
      }

      const item = find();

      if (item?.state !== "saved") {
        if (stopped.signal.aborted) {
          return undefined;
        }

        if (item?.state === "refused" && item.reason === RefusalReason.changed) {
          await client.seen(key);

          return "changed";
        }

        throw new Error(`the agent stops, because ${what} ended as ${item?.state ?? "nothing"}`);
      }

      await client.seen(key);

      return item.position;
    }

    async function plan(runOf: ReturnType<typeof client.announced>): Promise<void> {
      const cards = cardsIn(client.picture());

      if (cards.some(({ isPlanned }) => isPlanned)) {
        return;
      }

      const run = await save(
        "the start",
        { kind: "start", name: "Every card one week later", plannedObjects: cards.length },
        runOf,
      );

      if (run === undefined || run === "changed") {
        return;
      }

      const move = async (id: string): Promise<void> => {
        if (client.announced() !== runOf) {
          return;
        }

        const card = cardsIn(client.picture()).find((each) => each.id === id);
        const { historyId, position } = client.confirmed();

        if (stopped.signal.aborted || card === undefined || card.week >= lastWeek) {
          return;
        }

        const ended = await save(
          `a change of ${id}`,
          {
            ...{ kind: "changes", run, countsIn: historyId },
            changes: [{ ...setWeek(id, card.week + 1), seenUpTo: position }],
          },
          runOf,
        );

        if (ended === "changed") {
          await move(id);
        } else if (ended !== undefined) {
          count += 1;
          await clock.sleep(pauseMs, stopped.signal);
        }
      };

      for (const { id } of cards) {
        await move(id);

        if (stopped.signal.aborted || client.announced() !== runOf) {
          return;
        }
      }

      await save("the end", { kind: "end", target: run, reason: "finished", run }, runOf);
    }

    stopped.signal.addEventListener("abort", wake, { once: true });

    try {
      await until(() => client.picture().connection === "live");

      const runOf = client.announced();

      try {
        await plan(runOf);
      } catch (error) {
        if (client.announced() === runOf || !Error.isError(error) || error.name !== "RunIsOver") {
          throw error;
        }
      }

      return client.announced() === runOf ? count : "restored";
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

      isWorking = true;

      return work()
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
