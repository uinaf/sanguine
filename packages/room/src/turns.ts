import { eachBytes, turnBytes } from "./budget.ts";
import { Broken } from "./sending.ts";
import type { Shares } from "./shares.ts";

export type Line = {
  /** Reads the message now, or in a later turn of this connection. */
  readonly arrive: (message: Uint8Array) => void;
  /** Forgets what still waits. The client has no answer, so it sends that again (E5, E6). */
  readonly close: () => void;
};

export type Turns = {
  readonly open: (
    client: () => string,
    read: (message: Uint8Array) => void,
    lose: (message: Uint8Array, isFirst: boolean) => void,
    isSpare: (message: Uint8Array) => boolean,
  ) => Line;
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
  let hasRead = false;
  let turn = 0;

  async function run(): Promise<void> {
    if (isRunning) {
      return;
    }

    isRunning = true;

    try {
      while (inTurn.size > 0 || hasRead) {
        hasRead = false;
        await nextTurn();
        turn += 1;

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

  const goOn = () => {
    run().catch((cause: unknown) => {
      fail(new Broken("the next messages cannot be read", { cause }));
    });
  };

  return {
    open: (client, read, lose, isSpare) => {
      const waiting = new Set<Waiting>();
      const spare = new Set<Waiting>();
      let used = 0;
      let usedIn = 0;
      let isFull = false;

      const take = (message: Uint8Array) => {
        used += message.length;
        hasRead = true;
        read(message);
      };

      const begin = () => {
        if (usedIn !== turn) {
          used = 0;
          usedIn = turn;
        }
      };

      const forget = (each: Waiting) => {
        waiting.delete(each);
        spare.delete(each);
        each.free();
      };

      const serve = (): boolean => {
        begin();

        while (used < turnBytes) {
          const [next] = waiting;

          if (next === undefined) {
            return false;
          }

          forget(next);
          take(next.message);
        }

        return waiting.size > 0;
      };

      const forgetOldest = (): boolean => {
        const [oldest] = spare;

        if (oldest === undefined) {
          return false;
        }

        forget(oldest);

        return true;
      };

      const takePlace = (bytes: number): (() => void) | undefined => {
        let free = shares.take(client(), bytes, true);

        while (free === undefined && forgetOldest()) {
          free = shares.take(client(), bytes, true);
        }

        return free;
      };

      return {
        arrive: (message) => {
          if (isFull) {
            lose(message, false);

            return;
          }

          begin();

          if (waiting.size === 0 && used < turnBytes) {
            take(message);
            goOn();

            return;
          }

          const free = takePlace(message.length + eachBytes);

          const mayForget = isSpare(message);

          if (free === undefined && mayForget) {
            return;
          }

          if (free === undefined) {
            isFull = true;
            lose(message, true);

            return;
          }

          const each = { message, free };

          waiting.add(each);

          if (mayForget) {
            spare.add(each);
          }

          inTurn.add(serve);
          goOn();
        },
        close: () => {
          inTurn.delete(serve);

          waiting.forEach(forget);
        },
      };
    },
  };
}
