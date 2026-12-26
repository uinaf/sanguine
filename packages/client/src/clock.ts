import { shortestSleepMs } from "./budget.ts";
import type { Clock } from "./client.ts";

/**
 * Gives the clock a new signal for each sleep. So an app that leaves its listener there keeps
 * nothing once the sleep is over.
 */
export const withOwnSignals = (clock: Clock): Clock => ({
  now: clock.now,
  sleep: async (ms, stopped) => {
    if (stopped.aborted) {
      return;
    }

    const over = new AbortController();

    const stop = () => {
      over.abort();
    };

    stopped.addEventListener("abort", stop, { once: true });

    try {
      await clock.sleep(ms, over.signal);
    } finally {
      stopped.removeEventListener("abort", stop);
    }
  },
});

/**
 * A clock that never goes back. `awake` can stand still while the computer sleeps, and somebody can set
 * `wall` back. So it counts `awake`, and adds only what `wall` jumps ahead of it.
 */
export function newNow(awake: () => number, wall: () => number): () => number {
  let last = { awake: awake(), wall: wall() };
  let now = 0;

  return () => {
    const next = { awake: awake(), wall: wall() };
    const passed = next.awake - last.awake;
    const asleep = next.wall - last.wall - passed;

    now += passed + (asleep > shortestSleepMs ? asleep : 0);
    last = next;

    return now;
  };
}
