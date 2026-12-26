import { once } from "node:events";
import { setImmediate as nextTurn } from "node:timers/promises";

import type { Kept } from "@sanguine.build/client";
import { openPage, type Page } from "@sanguine.build/client/page";
import { openCore } from "@sanguine.build/core";
import { quietAnswer, quietQuestion } from "@sanguine.build/proto/quiet";
import { instance, parse } from "valibot";
import { WebSocket } from "ws";

import { patience } from "../../packages/client/src/budget.ts";
import { type FakeClock, newFakeClock, sleepOn } from "./clock.ts";

const limitMs = 60_000;
const mark = "bench";

export type Traffic = {
  messagesToServer: number;
  bytesToServer: number;
  messagesToTabs: number;
  bytesToTabs: number;
  deviceWrites: number;
};

export type Tab = {
  client: Page;
  clientId: () => string;
  settle: () => Promise<void>;
  leave: () => Promise<void>;
};

export type Tabs = {
  readonly all: ReadonlyArray<Tab>;
  readonly traffic: () => Traffic;
  readonly open: () => Promise<Tab>;
  readonly until: (isTrue: () => boolean, what: string) => Promise<void>;
  readonly settle: () => Promise<void>;
  readonly clock: FakeClock;
  readonly pass: (ms: number) => Promise<void>;
  readonly comeBack: () => Promise<void>;
  /** Closes every page. Ends when the server has closed its side too. */
  readonly leave: () => Promise<void>;
  readonly close: () => Promise<void>;
};

/** The shipped client, as a page runs it. Only its clock, its device and its luck are ours. */
export function newTabs(port: number, module: WebAssembly.Module): Tabs {
  const clock = newFakeClock();
  const pass = (ms: number) => clock.pass(ms, () => nextTurn());
  const all: Array<Tab> = [];
  const problems: Array<Error> = [];

  const traffic = {
    messagesToServer: 0,
    bytesToServer: 0,
    messagesToTabs: 0,
    bytesToTabs: 0,
    deviceWrites: 0,
  };

  const waiting = new Set<() => void>();

  const toServer = (bytes: number) => {
    traffic.messagesToServer += 1;
    traffic.bytesToServer += bytes;
  };

  const toTabs = (bytes: number) => {
    traffic.messagesToTabs += 1;
    traffic.bytesToTabs += bytes;
  };

  const changed = () => {
    for (const look of waiting) {
      look();
    }
  };

  async function until(isTrue: () => boolean, what: string): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<undefined>();

    const look = () => {
      const [problem] = problems;

      if (problem !== undefined) {
        reject(problem);
      } else if (isTrue()) {
        resolve(undefined);
      }
    };

    const timer = setTimeout(() => {
      reject(new Error(`${what} did not happen in ${limitMs / 1000} s`));
    }, limitMs);

    waiting.add(look);
    look();

    try {
      await promise;
    } finally {
      clearTimeout(timer);
      waiting.delete(look);
    }
  }

  async function open(): Promise<Tab> {
    let kept: Kept | undefined;
    let socket: WebSocket | undefined;

    const client = await openPage(
      {
        clock: {
          now: clock.now,
          sleep: (ms, stopped) => sleepOn(clock, ms, stopped),
        },
        openCore: () => openCore(module),
        device: {
          load: async () => kept,
          keep: async (next) => {
            traffic.deviceWrites += 1;
            kept = next;
          },
        },
        closedTabs: {
          areWaiting: async () => false,
          take: async () => undefined,
          free: async () => {},
        },
        connect: ({ opened, answered, received, closed }) => {
          const now = new WebSocket(`ws://127.0.0.1:${port}/canvas`, {
            origin: `http://127.0.0.1:${port}`,
          });

          socket = now;
          now.binaryType = "arraybuffer";
          now.on("open", opened);
          now.on("error", () => {});
          now.on("close", closed);
          now.on("message", (data, isBinary) => {
            if (!isBinary && String(data) === quietAnswer) {
              toTabs(quietAnswer.length);
              answered();

              return;
            }

            const bytes = new Uint8Array(parse(instance(ArrayBuffer), data));

            toTabs(bytes.length);
            received(bytes);
          });
          now.on("ping", ({ length }) => {
            toTabs(length);
            toServer(length);
          });
          now.on("pong", (data) => {
            if (data.toString() !== mark) {
              toTabs(data.length);
            }
          });

          return {
            send: (message) => {
              toServer(message.length);
              now.send(message);
            },
            ask: () => {
              toServer(quietQuestion.length);
              now.send(quietQuestion);
            },
            close: () => {
              now.close();
            },
          };
        },
        digest: async (content) =>
          new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
        random: () => 0.5,
        newName: () => crypto.getRandomValues(new Uint8Array(16)),
        report: (problem) => {
          problems.push(problem);
          changed();
        },
      },
      changed,
    );

    const tab: Tab = {
      client,
      clientId: () => kept?.clientId ?? "",
      settle: async () => {
        if (socket?.readyState !== WebSocket.OPEN) {
          return;
        }

        const over = new AbortController();
        const options = { signal: over.signal };

        const lost = once(socket, "close", options).then(() => {
          throw new Error("a tab lost its connection during a step");
        });

        const answered = once(socket, "pong", options);

        socket.ping(mark);

        try {
          await Promise.race([answered, lost]);
        } finally {
          over.abort();
        }
      },
      leave: async () => {
        const gone = socket && once(socket, "close");

        await client.close();
        await gone;
      },
    };

    all.push(tab);
    await until(() => client.picture().connection === "live", "a tab going live");

    return tab;
  }

  return {
    ...{ all, open, until, clock, pass },
    traffic: () => ({ ...traffic }),
    settle: async () => {
      for (const _round of [1, 2]) {
        await Promise.all(all.map((tab) => tab.settle()));
        await nextTurn();
      }
    },
    comeBack: async () => {
      await pass(patience.longestPauseMs);
      await until(
        () => all.every(({ client }) => client.picture().connection === "live"),
        "every tab going live again",
      );
    },
    leave: async () => {
      await Promise.all(all.splice(0).map((tab) => tab.leave()));
    },
    close: async () => {
      await Promise.all(all.map(({ client }) => client.close()));
    },
  };
}
