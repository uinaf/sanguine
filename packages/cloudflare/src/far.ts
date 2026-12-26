import { type AwayCore, isLost, Lost } from "@sanguine.build/checker";
import { version } from "@sanguine.build/core/inside";
import { instance, is, object, parseJson, picklist, pipe, safeParse, string } from "valibot";

import { answerMs } from "./budget.ts";
import { type ObjectNamespace, takeSocket } from "./platform.ts";

const Failed = pipe(
  string(),
  parseJson(),
  object({ why: picklist(["trap", "memory"]), message: string() }),
);

export const textOf = (why: "trap" | "memory", message: string): string =>
  JSON.stringify({ why, message });

const addressOf = (ours: string): string => `https://checker.invalid/${encodeURIComponent(ours)}`;

export const versionIn = (address: string): string =>
  decodeURIComponent(new URL(address).pathname.slice(1));

/** A core in the object `Checker` of this canvas. After a `Lost` it gives no more answers. */
export function openFar(checkers: ObjectNamespace, canvas: string): AwayCore {
  let lost: Lost | undefined;
  let waiting: PromiseWithResolvers<Uint8Array> | undefined;
  let open: WebSocket | undefined;
  let isOver = false;

  const over = new AbortController();

  const lose = (why: Lost["why"], message: string, cause?: unknown): void => {
    lost ??= new Lost(why, message, { cause });
    waiting?.reject(lost);
    waiting = undefined;
  };

  async function connect(): Promise<WebSocket | undefined> {
    try {
      const answer = await checkers.getByName(canvas).fetch(
        new Request(addressOf(version), {
          headers: { upgrade: "websocket" },
          signal: over.signal,
        }),
      );

      const socket = takeSocket(answer);

      if (socket === undefined) {
        throw new Error(`the checker answered ${answer.status}: ${await answer.text()}`);
      }

      socket.accept();
      socket.binaryType = "arraybuffer";
      socket.addEventListener("message", ({ data }) => {
        if (is(instance(ArrayBuffer), data)) {
          waiting?.resolve(new Uint8Array(data));
          waiting = undefined;
        } else {
          const { success, output } = safeParse(Failed, data);

          lose(
            success ? output.why : "gone",
            success ? output.message : "it said something unknown",
          );
        }
      });
      socket.addEventListener("close", () => {
        lose("gone", "the object of the check has ended");
      });
      socket.addEventListener("error", () => {
        lose("gone", "the connection to the object of the check broke");
      });

      if (isOver) {
        socket.close();
      }

      open = socket;

      return socket;
    } catch (error) {
      lose("gone", `the object of the check does not answer: ${String(error)}`, error);

      return undefined;
    }
  }

  const connected = connect();

  const end = async (): Promise<void> => {
    isOver = true;

    if (open === undefined) {
      over.abort();
    } else {
      open.close();
    }
  };

  return {
    version,
    step: async (input) => {
      const answer = Promise.withResolvers<Uint8Array>();

      const late = setTimeout(() => {
        lose("silence", `the object of the check gave no answer for ${answerMs} ms`);
      }, answerMs);

      waiting = answer;

      try {
        const send = async (): Promise<void> => {
          const socket = await connected;

          if (lost !== undefined) {
            answer.reject(lost);

            return;
          }

          try {
            socket?.send(new Uint8Array(input));
          } catch (error) {
            lose("gone", "the connection to the object of the check is closed", error);
          }
        };

        void send();

        return await answer.promise;
      } finally {
        clearTimeout(late);
      }
    },
    [Symbol.asyncDispose]: end,
  };
}

/** Gives a core that is lost already when an earlier one was. So a check starts its object only once. */
export function onlyOne(open: () => AwayCore): () => AwayCore {
  let lost: Lost | undefined;

  return () => {
    const before = lost;

    if (before !== undefined) {
      return {
        version,
        step: () => Promise.reject(before),
        [Symbol.asyncDispose]: async () => {},
      };
    }

    const core = open();

    return {
      ...core,
      step: async (input) => {
        try {
          return await core.step(input);
        } catch (error) {
          lost = isLost(error) ? error : lost;
          throw error;
        }
      },
    };
  };
}
