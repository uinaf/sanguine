import { syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";
import timers from "node:timers";
import promises from "node:timers/promises";

import { type FakeClock, newFakeClock } from "./clock.ts";

type Run = (...given: ReadonlyArray<unknown>) => void;

class FakeTimer {
  readonly #start: () => () => void;
  #stop: () => void;

  constructor(start: () => () => void) {
    this.#start = start;
    this.#stop = start();
  }

  close(): this {
    this.#stop();

    return this;
  }

  refresh(): this {
    this.#stop();
    this.#stop = this.#start();

    return this;
  }

  ref(): this {
    return this;
  }

  unref(): this {
    return this;
  }

  hasRef(): boolean {
    return true;
  }

  [Symbol.dispose](): void {
    this.close();
  }
}

const clear = (timer?: FakeTimer): void => {
  timer?.close();
};

const nextTurn = (run: () => void): (() => void) => {
  const turn = setImmediate(run);

  return () => {
    clearImmediate(turn);
  };
};

const missing = (): never => {
  throw new Error("the bench has no simulated setInterval from node:timers/promises");
};

/**
 * Puts every timer of this process, its `Date` and `performance.now()` on one simulated clock. A room
 * believes the later of the two times. If only one of them stood still, a claim would end on a busy
 * computer, and the timer that extends it would never come.
 */
export function takeTimers(startMs: number): FakeClock {
  const clock = newFakeClock();

  const once = (run: Run, ms = 1, ...given: ReadonlyArray<unknown>) =>
    new FakeTimer(() =>
      clock.add(ms, () => {
        run(...given);
      }),
    );

  const again = (run: Run, ms = 1, ...given: ReadonlyArray<unknown>) =>
    new FakeTimer(() => {
      const tick = () => {
        stop = clock.add(ms, tick);
        run(...given);
      };

      let stop = clock.add(ms, tick);

      return () => {
        stop();
      };
    });

  const sleep = <Value>(ms = 1, value?: Value, { signal }: { signal?: AbortSignal } = {}) =>
    new Promise<Value | undefined>((resolve, reject) => {
      signal?.throwIfAborted();

      const abort = () => {
        stop();
        reject(signal?.reason);
      };

      const done = () => {
        signal?.removeEventListener("abort", abort);
        resolve(value);
      };

      const stop = ms === 0 ? nextTurn(done) : clock.add(ms, done);

      signal?.addEventListener("abort", abort, { once: true });
    });

  const fakes = { setTimeout: once, setInterval: again, clearTimeout: clear, clearInterval: clear };

  for (const [name, value] of Object.entries(fakes)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    Object.defineProperty(timers, name, { value, configurable: true, writable: true });
  }

  Object.defineProperty(promises, "setTimeout", { value: sleep });
  Object.defineProperty(promises, "setInterval", { value: missing });
  Object.defineProperty(promises.scheduler, "wait", {
    value: (ms: number, options?: { signal?: AbortSignal }) => sleep(ms, undefined, options),
  });
  Object.defineProperty(performance, "now", { value: clock.now });
  mock.timers.enable({ apis: ["Date"], now: startMs });
  syncBuiltinESMExports();

  return {
    ...clock,
    pass: async (ms, rest) => {
      const end = clock.now() + ms;

      for (let next = clock.next(); next !== undefined; next = clock.next()) {
        if (clock.now() + next > end) {
          break;
        }

        mock.timers.setTime(startMs + clock.now() + next);
        await clock.pass(next, rest);
      }

      mock.timers.setTime(startMs + end);
      await clock.pass(end - clock.now(), rest);
    },
  };
}
