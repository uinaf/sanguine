import type { Clock } from "../src/inside.ts";
import { start } from "./by-hand.ts";

export type TestClock = Clock & {
  /** Time passes only when a test says so, and everybody who has to wakes up. */
  readonly pass: (ms: number) => Promise<void>;
  /** Another time on the clock. Nobody wakes for it. */
  readonly jump: (ms: number) => void;
  readonly sleeping: () => number;
};

export const settle = () => new Promise(setImmediate);

export function newClock(): TestClock {
  let now = start;
  const sleepers = new Set<{ left: number; readonly wake: () => void }>();

  return {
    now: () => now,
    sleeping: () => sleepers.size,
    jump: (ms) => {
      now += ms;
    },
    sleep: (ms, stopped) => {
      const { promise, resolve } = Promise.withResolvers<void>();

      const sleeper = {
        left: ms,
        wake: () => {
          sleepers.delete(sleeper);
          resolve();
        },
      };

      sleepers.add(sleeper);
      stopped.addEventListener("abort", sleeper.wake, { once: true });

      return promise;
    },
    pass: async (ms) => {
      now += ms;

      for (const sleeper of [...sleepers]) {
        sleeper.left -= ms;

        if (sleeper.left <= 0) {
          sleeper.wake();
        }
      }

      await settle();
    },
  };
}
