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
  readonly open: (
    client: () => string,
    read: (message: Uint8Array) => void,
    lose: (message: Uint8Array, isFirst: boolean) => void,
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
    open: (client, read, lose) => {
      const waiting: Array<Waiting> = [];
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

      const serve = (): boolean => {
        begin();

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
            lose(message, false);

            return;
          }

          begin();

          if (waiting.length === 0 && used < turnBytes) {
            take(message);
            goOn();

            return;
          }

          const free = shares.take(client(), message.length + backlog.eachBytes);

          if (free === undefined) {
            isFull = true;
            lose(message, true);

            return;
          }

          waiting.push({ message, free });
          inTurn.add(serve);
          goOn();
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
