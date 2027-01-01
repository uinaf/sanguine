import type { Clock } from "@sanguine.build/room";

const real = Date.now.bind(Date);

type Sleeper = {
  readonly until: number;
  readonly wake: () => void;
  timer: ReturnType<typeof setTimeout> | undefined;
};

type Time = {
  ahead: number;
  standsAt?: number | undefined;
  advance: (ms: number) => void;
  sleeping: () => number;
};

const sleepers = new Set<Sleeper>();

/**
 * How far the time of day of this Worker is ahead, or the moment at which it stands still. Timers of
 * `clock` follow it; other timers go on. Import this file first, before somebody takes the clock.
 */
export const time: Time = {
  ahead: 0,
  sleeping: () => sleepers.size,
  advance: (ms) => {
    time.ahead += ms;

    if (time.standsAt !== undefined) {
      time.standsAt += ms;
    }

    const now = Date.now();

    for (const sleeper of [...sleepers]) {
      const left = sleeper.until - now;

      if (left <= 0) {
        sleeper.wake();
      } else {
        clearTimeout(sleeper.timer);
        sleeper.timer = setTimeout(sleeper.wake, left);
      }
    }
  },
};

Date.now = () => time.standsAt ?? real() + time.ahead;

/** The clock of this Worker: its time of day, with sleeps the test can wake with `time.advance`. */
export const clock: Clock = {
  now: Date.now,
  sleep: (ms, stopped) =>
    new Promise((resolve) => {
      if (stopped.aborted) {
        resolve();

        return;
      }

      const sleeper: Sleeper = {
        until: Date.now() + ms,
        timer: undefined,
        wake: () => {
          clearTimeout(sleeper.timer);
          stopped.removeEventListener("abort", sleeper.wake);
          sleepers.delete(sleeper);
          resolve();
        },
      };

      sleepers.add(sleeper);
      sleeper.timer = setTimeout(sleeper.wake, ms);
      stopped.addEventListener("abort", sleeper.wake, { once: true });
    }),
};
