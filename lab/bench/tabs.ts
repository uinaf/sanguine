import { once } from "node:events";
import { setImmediate as nextTurn } from "node:timers/promises";

import { type Client, type Clock, type Kept, openClient } from "@sanguine.build/client";
import { openCore } from "@sanguine.build/core";
import { instance, parse } from "valibot";
import { WebSocket } from "ws";

const longestPauseMs = 2000;
const limitMs = 60_000;
const mark = "bench";

export type Traffic = {
  messagesToServer: number;
  bytesToServer: number;
  messagesToTabs: number;
  bytesToTabs: number;
};

export type Tab = { client: Client; clientId: () => string; settle: () => Promise<void> };

type Timer = { at: number; wake: () => void };

/** A clock that stands still until somebody moves it. */
export function newClock(): { clock: Clock; pass: (ms: number) => void } {
  const timers = new Set<Timer>();
  let now = 0;

  return {
    clock: {
      sleep: (ms, stopped) =>
        new Promise((resolve) => {
          const timer = {
            at: now + ms,
            wake: () => {
              timers.delete(timer);
              resolve();
            },
          };

          if (stopped.aborted) {
            resolve();
          } else {
            timers.add(timer);
            stopped.addEventListener("abort", timer.wake, { once: true });
          }
        }),
    },
    pass: (ms) => {
      now += ms;

      for (const timer of [...timers].filter(({ at }) => at <= now)) {
        timer.wake();
      }
    },
  };
}

export type Tabs = {
  readonly all: ReadonlyArray<Tab>;
  readonly traffic: () => Traffic;
  readonly open: () => Promise<Tab>;
  readonly until: (isTrue: () => boolean, what: string) => Promise<void>;
  readonly settle: () => Promise<void>;
  readonly pass: (ms: number) => void;
  readonly comeBack: () => Promise<void>;
  readonly close: () => void;
};

/** The shipped client, as a page runs it. Only its clock, its device and its luck are ours. */
export function newTabs(port: number, module: WebAssembly.Module): Tabs {
  const { clock, pass } = newClock();
  const all: Array<Tab> = [];
  const problems: Array<Error> = [];
  const traffic = { messagesToServer: 0, bytesToServer: 0, messagesToTabs: 0, bytesToTabs: 0 };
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

    const client = await openClient(
      {
        clock,
        openCore: () => openCore(module),
        device: {
          load: async () => kept,
          keep: async (next) => {
            kept = next;
          },
        },
        connect: ({ opened, received, closed }) => {
          const now = new WebSocket(`ws://127.0.0.1:${port}/canvas`, {
            origin: `http://127.0.0.1:${port}`,
          });

          socket = now;
          now.binaryType = "arraybuffer";
          now.on("open", opened);
          now.on("error", () => {});
          now.on("close", closed);
          now.on("message", (data) => {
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
            close: () => {
              now.close();
            },
          };
        },
        digest: async (content) =>
          new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
        random: () => 0.5,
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
    };

    all.push(tab);
    await until(() => client.picture().connection === "live", "a tab going live");

    return tab;
  }

  return {
    ...{ all, open, until, pass },
    traffic: () => ({ ...traffic }),
    settle: async () => {
      for (const _round of [1, 2]) {
        await Promise.all(all.map((tab) => tab.settle()));
        await nextTurn();
      }
    },
    comeBack: async () => {
      pass(longestPauseMs);
      await until(
        () => all.every(({ client }) => client.picture().connection === "live"),
        "every tab going live again",
      );
    },
    close: () => {
      for (const { client } of all) {
        client.close();
      }
    },
  };
}
