/** Simulated time. It stands still until somebody moves it. */
export type FakeClock = {
  readonly now: () => number;
  /** Gives a function that takes the timer away. */
  readonly add: (ms: number, wake: () => void) => () => void;
  /** How long until the next timer. Nothing when no timer waits. */
  readonly next: () => number | undefined;
  /** Runs each timer at its own time. `rest` lets its work finish before the next one. */
  readonly pass: (ms: number, rest: () => Promise<void>) => Promise<void>;
};

type Timer = { at: number; wake: () => void };

export function newFakeClock(): FakeClock {
  const timers = new Set<Timer>();
  let now = 0;

  const first = (): Timer | undefined =>
    [...timers].reduce<Timer | undefined>(
      (soonest, timer) => (soonest === undefined || timer.at < soonest.at ? timer : soonest),
      undefined,
    );

  return {
    now: () => now,
    add: (ms, wake) => {
      const timer = { at: now + Math.max(1, Math.trunc(ms) || 0), wake };

      timers.add(timer);

      return () => {
        timers.delete(timer);
      };
    },
    next: () => {
      const timer = first();

      return timer === undefined ? undefined : timer.at - now;
    },
    pass: async (ms, rest) => {
      const end = now + ms;

      for (let timer = first(); timer !== undefined && timer.at <= end; timer = first()) {
        now = timer.at;
        timers.delete(timer);
        timer.wake();
        await rest();
      }

      now = end;
    },
  };
}
