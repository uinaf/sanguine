/** Simulated time. It stands still until somebody moves it. */
export type FakeClock = {
  readonly now: () => number;
  /** Gives a function that takes the timer away. */
  readonly add: (ms: number, wake: () => void) => () => void;
  /** How long until the next timer that was not set for `but` ms. Nothing when none waits. */
  readonly next: (but?: number) => number | undefined;
  /** Runs each timer at its own time. `rest` lets its work finish before the next one. */
  readonly pass: (ms: number, rest: () => Promise<void>) => Promise<void>;
};

type Timer = { at: number; ms: number; wake: () => void };

export function newFakeClock(): FakeClock {
  const timers = new Set<Timer>();
  let now = 0;

  const first = (but?: number): Timer | undefined =>
    [...timers]
      .filter(({ ms }) => ms !== but)
      .reduce<Timer | undefined>(
        (soonest, timer) => (soonest === undefined || timer.at < soonest.at ? timer : soonest),
        undefined,
      );

  return {
    now: () => now,
    add: (ms, wake) => {
      const timer = { at: now + Math.max(1, Math.trunc(ms) || 0), ms, wake };

      timers.add(timer);

      return () => {
        timers.delete(timer);
      };
    },
    next: (but) => {
      const timer = first(but);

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

/** Ends at its time, or before it when `stopped` does. It leaves nothing on the signal. */
export const sleepOn = (clock: FakeClock, ms: number, stopped: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const end = () => {
      stop();
      stopped.removeEventListener("abort", end);
      resolve();
    };

    const stop = clock.add(ms, end);

    if (stopped.aborted) {
      end();
    } else {
      stopped.addEventListener("abort", end, { once: true });
    }
  });

export type Side = {
  /** How long until its next timer. Nothing when no timer waits. */
  readonly next: () => Promise<number | undefined>;
  readonly pass: (ms: number) => Promise<void>;
};

/**
 * Moves all sides from one timer to the next until none waits, or until the limit. No side may go
 * further than the next timer of any of them, because that timer can start or stop work in another.
 * When none waits, `lastMs` more pass once, for a timer that `next` does not name.
 * They move one after the other, so what one starts in another can start up to one step early.
 */
export async function runOut(
  limitMs: number,
  sides: ReadonlyArray<Side>,
  lastMs = 0,
): Promise<void> {
  let last = lastMs;

  for (let left = limitMs; left > 0;) {
    const waits: Array<number> = [];

    for (const side of sides) {
      const next = await side.next();

      if (next !== undefined) {
        waits.push(next);
      }
    }

    if (waits.length === 0 && last === 0) {
      return;
    }

    const ms = Math.min(left, ...(waits.length === 0 ? [last] : waits));

    last = waits.length === 0 ? 0 : lastMs;

    for (const side of sides) {
      await side.pass(ms);
    }

    left -= ms;
  }
}
