export type Clock = {
  /**
   * Milliseconds since 1970 in UTC. It may jump. The time in a log never goes back: after a clock that was
   * far ahead, each later entry of that canvas gets the same time until the clock is there again.
   */
  readonly now: () => number;
  /** Ends early when `stopped` does. */
  readonly sleep: (ms: number, stopped: AbortSignal) => Promise<void>;
};

/**
 * Gives the clock a new signal for each sleep. So a host that leaves its listener there keeps
 * nothing once the sleep is over.
 */
export const withOwnSignals = (clock: Clock): Clock => ({
  now: () => clock.now(),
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
