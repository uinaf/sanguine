/** Simulated time. It stands still until somebody moves it. */
export type FakeClock = {
  readonly now: () => number;
  /** Gives a function that takes the timer away. */
  readonly add: (ms: number, wake: () => void) => () => void;
  /** How long until the next timer. Nothing when none waits. It leaves out the `endless` ones. */
  readonly next: (...endless: ReadonlyArray<Endless>) => number | undefined;
  /** Runs each timer at its own time. `rest` lets its work finish before the next one. */
  readonly pass: (ms: number, rest: () => Promise<void>) => Promise<void>;
};

/** So many timers of this length may wait for ever. One more than that has a reason of its own. */
export type Endless = { readonly ms: number; readonly most: number };

type Timer = { at: number; ms: number; wake: () => void };

export function newFakeClock(): FakeClock {
  const timers = new Set<Timer>();
  let now = 0;

  const isEndless = ({ ms }: Timer, endless: ReadonlyArray<Endless>): boolean => {
    const most = endless.find((each) => each.ms === ms)?.most ?? 0;

    return [...timers].filter((timer) => timer.ms === ms).length <= most;
  };

  const first = (endless: ReadonlyArray<Endless> = []): Timer | undefined =>
    [...timers]
      .filter((timer) => !isEndless(timer, endless))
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
    next: (...endless) => {
      const timer = first(endless);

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
 * Moves all sides from one timer to the next until none waits before the limit. No side may go
 * further than the next timer of any of them, because that timer can start or stop work in another.
 * They move one after the other, so what one starts in another can start up to one step early.
 */
export async function runOut(limitMs: number, sides: ReadonlyArray<Side>): Promise<void> {
  for (let left = limitMs; left > 0;) {
    const waits: Array<number> = [];

    for (const side of sides) {
      const next = await side.next();

      if (next !== undefined) {
        waits.push(next);
      }
    }

    if (waits.length === 0 || Math.min(...waits) > left) {
      return;
    }

    const ms = Math.min(left, ...waits);

    for (const side of sides) {
      await side.pass(ms);
    }

    left -= ms;
  }
}
