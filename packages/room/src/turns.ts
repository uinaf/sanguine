import { backlog, turnBytes } from "./budget.ts";
import { Broken } from "./sending.ts";
import type { Shares } from "./shares.ts";

export type Line = {
  /** Reads the message now, or in a later turn of this connection. */
  readonly arrive: (message: Uint8Array) => void;
  /** Forgets what still waits. The client has no answer, so it sends that again (E5, E6). */
  readonly close: () => void;
};

export type Turns = {
  readonly open: (client: () => string, read: (message: Uint8Array) => void) => Line;
};

type Waiting = { readonly message: Uint8Array; readonly free: () => void };

/**
 * Lets the connections of a room take turns, so that nobody waits for all messages of another one.
 * Messages of one connection never change their order.
 */
export function newTurns(
  nextTurn: () => Promise<void>,
  shares: Shares,
  fail: (problem: Error) => void,
): Turns {
  const inTurn = new Set<() => boolean>();
  let isRunning = false;

  async function run(): Promise<void> {
    if (isRunning) {
      return;
    }

    isRunning = true;

    try {
      while (inTurn.size > 0) {
        await nextTurn();

        const [serve] = inTurn;

        if (serve !== undefined) {
          inTurn.delete(serve);

          if (serve()) {
            inTurn.add(serve);
          }
        }
      }
    } finally {
      isRunning = false;
    }
  }

  return {
    open: (client, read) => {
      const waiting: Array<Waiting> = [];
      let used = 0;
      let isFull = false;

      const take = (message: Uint8Array) => {
        used += message.length;
        read(message);
      };

      const serve = (): boolean => {
        used = 0;

        while (used < turnBytes) {
          const next = waiting.shift();

          if (next === undefined) {
            return false;
          }

          next.free();
          take(next.message);
        }

        return waiting.length > 0;
      };

      return {
        arrive: (message) => {
          if (isFull) {
            return;
          }

          if (waiting.length === 0 && used < turnBytes) {
            take(message);

            return;
          }

          const free = shares.take(client(), message.length + backlog.eachBytes);

          if (free === undefined) {
            isFull = true;

            return;
          }

          waiting.push({ message, free });
          inTurn.add(serve);
          run().catch((cause: unknown) => {
            fail(new Broken("the next messages cannot be read", { cause }));
          });
        },
        close: () => {
          inTurn.delete(serve);

          for (const { free } of waiting.splice(0)) {
            free();
          }
        },
      };
    },
  };
}
