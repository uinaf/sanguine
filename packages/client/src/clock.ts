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
 * A clock that never goes back. `performance.now` can stand still while the computer sleeps, and
 * `Date.now` can be set back. So it counts the one that went further since the last look.
 */
export function newNow(clocks: ReadonlyArray<() => number>): () => number {
  let last = clocks.map((read) => read());
  let now = 0;

  return () => {
    const next = clocks.map((read) => read());

    now += Math.max(...next.map((time, at) => time - (last[at] ?? time)));
    last = next;

    return now;
  };
}
