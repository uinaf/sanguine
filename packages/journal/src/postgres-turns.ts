import { patience } from "./budget.ts";
import type { PostgresPool } from "./postgres.ts";

/** Waits for a turn, and answers with the call that ends it. */
export type Turns = () => Promise<() => void>;

function newTurns({ options }: PostgresPool): Turns {
  const waiting = new Set<() => void>();
  let free = Math.max(1, (options?.max ?? Infinity) - 1);

  const leave = (): void => {
    const [next] = waiting;

    if (next === undefined) {
      free += 1;
    } else {
      waiting.delete(next);
      next();
    }
  };

  return async () => {
    if (free > 0) {
      free -= 1;

      return leave;
    }

    const { promise, resolve, reject } = Promise.withResolvers<void>();

    waiting.add(resolve);

    const timer = setTimeout(
      () => {
        waiting.delete(resolve);
        reject(new Error("every connection for writes is in use"));
      },
      (options?.connectionTimeoutMillis ?? 0) || patience.answerMs,
    );

    try {
      await promise;
    } finally {
      clearTimeout(timer);
    }

    return leave;
  };
}

const turnsOf = new WeakMap<PostgresPool, Turns>();

/**
 * A write can wait for a standby for a long time, and it keeps its connection. So writes never take
 * the last one of a pool, and reads go on.
 */
export function writesOf(pool: PostgresPool): Turns {
  const turns = turnsOf.get(pool) ?? newTurns(pool);

  turnsOf.set(pool, turns);

  return turns;
}
