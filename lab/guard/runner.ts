import { chai, type RunnerTestCase, TestRunner } from "vite-plus/test";

const flag = "number in the test";
const numbers = new WeakMap<Error, unknown>();
const { prototype } = chai.Assertion;
let count = 0;
let together = false;

chai.util.overwriteMethod(
  prototype,
  "withTest",
  (next: (test: RunnerTestCase) => void) =>
    function withNumber(this: Chai.Assertion, test: RunnerTestCase) {
      count += 1;
      together ||= (test.promises ?? []).length > 0;
      chai.util.flag(this, flag, count);

      return next.call(this, test);
    },
);

const matchers = Object.getOwnPropertyNames(prototype).filter((name) => /^to[A-Z]/u.test(name));

for (const name of ["assert", ...matchers]) {
  chai.util.overwriteMethod(
    prototype,
    name,
    (next: (...args: Array<unknown>) => void) =>
      function withNumberedError(this: Chai.Assertion, ...args: Array<unknown>) {
        try {
          return next.apply(this, args);
        } catch (error) {
          if (error instanceof Error) {
            numbers.set(error, chai.util.flag(this, flag));
          }

          throw error;
        }
      },
  );
}

export default class extends TestRunner {
  override onBeforeTryTask(...args: Parameters<TestRunner["onBeforeTryTask"]>): void {
    count = 0;
    together = false;
    super.onBeforeTryTask(...args);
  }

  async runTask(test: RunnerTestCase): Promise<void> {
    try {
      await TestRunner.getTestFn(test)();
    } catch (error) {
      const number = error instanceof Error ? numbers.get(error) : undefined;

      Object.assign(test.meta, { failedAssertion: number ?? 0, together });

      throw error;
    }
  }
}
