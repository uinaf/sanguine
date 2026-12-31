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

/** Does something later, unless the function that it returns is called before. */
export function later(clock: Clock, ms: number, act: () => void): () => void {
  const stopped = new AbortController();

  const wait = async () => {
    await clock.sleep(ms, stopped.signal);

    if (!stopped.signal.aborted) {
      act();
    }
  };

  void wait();

  return () => {
    stopped.abort();
  };
}

class NoAnswer extends Error {
  override readonly name = "NoAnswer";
}

/**
 * One limit for the wait for all answers that go through it. Call `stop` when the last one is there.
 * `why` gives what kept the answer back, if anybody knows.
 */
export function deadline(
  clock: Clock,
  ms: number,
  who: string,
  why: () => ErrorOptions | undefined = () => undefined,
): { answer: <Answer>(answer: Promise<Answer>) => Promise<Answer>; stop: () => void } {
  const { promise: late, reject } = Promise.withResolvers<never>();

  late.catch(() => {});

  const stop = later(clock, ms, () => {
    reject(new NoAnswer(`${who} gave no answer in ${ms / 1000} seconds`, why()));
  });

  return { answer: async (answer) => Promise.race([answer, late]), stop };
}
