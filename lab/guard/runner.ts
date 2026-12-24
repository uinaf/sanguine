import { types } from "node:util";

import { chai, type RunnerTestCase, TestRunner, vi } from "vite-plus/test";

import { makeStep, orderOfAll, type Step } from "./order.ts";

const flag = "number in the test";
const numbers = new WeakMap<Error, unknown>();
const waiting = new Set<unknown>();
const waits = new Set<unknown>();
const steps: Array<Step> = [];
const { prototype } = chai.Assertion;
let count = 0;
let together = false;

function takeStep(): void {
  steps.push(makeStep(waits.size > 0));
  together ||= waiting.size > 0;
}

function numbered<T>(error: T, assertion: Chai.Assertion): T {
  if (error instanceof Error && !numbers.has(error)) {
    numbers.set(error, chai.util.flag(assertion, flag));
  }

  return error;
}

async function inWait<T>(run: () => T | Promise<T>): Promise<T> {
  return await run();
}

function watch<O>(wait: <T>(run: () => Promise<T>, options?: O) => Promise<T>) {
  return async <T>(run: () => T | Promise<T>, options?: O): Promise<T> => {
    const id = Symbol("wait");
    const start = count;

    takeStep();
    waits.add(id);
    together ||= waits.size > 1;

    try {
      return await wait(() => {
        count = start;

        return inWait(run);
      }, options);
    } finally {
      waits.delete(id);
    }
  };
}

Object.assign(vi, { waitFor: watch(vi.waitFor), waitUntil: watch(vi.waitUntil) });

chai.util.overwriteMethod(
  prototype,
  "withTest",
  (next: (test: RunnerTestCase) => void) =>
    function withNumber(this: Chai.Assertion, test: RunnerTestCase) {
      count += 1;
      takeStep();
      chai.util.flag(this, flag, count);

      return next.call(this, test);
    },
);

chai.util.overwriteMethod(
  prototype,
  "withContext",
  (next: (context: { poll?: boolean }) => void) =>
    function withPoll(this: Chai.Assertion, context: { poll?: boolean }) {
      if (context.poll === true) {
        waiting.add(chai.util.flag(this, flag));
      }

      return next.call(this, context);
    },
);

for (const name of ["resolves", "rejects"]) {
  chai.util.overwriteProperty(
    prototype,
    name,
    (next: () => void) =>
      function withPromise(this: Chai.Assertion) {
        const number: unknown = chai.util.flag(this, flag);
        const object: unknown = chai.util.flag(this, "object");

        waiting.add(number);

        if (types.isPromise(object)) {
          const promise = object.finally(() => {});
          const settle = promise.then.bind(promise);

          promise.then = (...then) =>
            settle(...then).catch((error: unknown) => {
              waiting.delete(number);
              throw numbered(error, this);
            });
          chai.util.flag(this, "object", promise);
        }

        return next.call(this);
      },
  );
}

const matchers = Object.getOwnPropertyNames(prototype).filter((name) => /^to[A-Z]/u.test(name));

for (const name of ["assert", ...matchers]) {
  chai.util.overwriteMethod(
    prototype,
    name,
    (next: (...args: Array<unknown>) => void) =>
      function withNumberedError(this: Chai.Assertion, ...args: Array<unknown>) {
        const number: unknown = chai.util.flag(this, flag);

        try {
          const result = next.apply(this, args);

          waiting.delete(number);

          return result;
        } catch (error) {
          throw numbered(error, this);
        }
      },
  );
}

export default class extends TestRunner {
  override onBeforeTryTask(...args: Parameters<TestRunner["onBeforeTryTask"]>): void {
    count = 0;
    together = false;
    waiting.clear();
    waits.clear();
    super.onBeforeTryTask(...args);
  }

  async runTask(test: RunnerTestCase): Promise<void> {
    const call = makeStep(false);

    steps.length = 0;

    try {
      await TestRunner.getTestFn(test)();
    } catch (error) {
      const order = orderOfAll(call, steps);

      Object.assign(test.meta, {
        failedAssertion: (error instanceof Error ? numbers.get(error) : undefined) ?? 0,
        order: together && order !== "unknown runner" ? "at once" : order,
      });

      throw error;
    }
  }
}
