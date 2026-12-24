import type { Clock } from "./client.ts";

/**
 * Gives the clock a new signal for each sleep. So an app that leaves its listener there keeps
 * nothing once the sleep is over.
 */
export const withOwnSignals = <T extends { readonly clock: Clock }>(tab: T): T => ({
  ...tab,
  clock: {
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
        await tab.clock.sleep(ms, over.signal);
      } finally {
        stopped.removeEventListener("abort", stop);
      }
    },
  } satisfies Clock,
});
