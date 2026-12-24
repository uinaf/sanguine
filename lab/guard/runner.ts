import { chai, type RunnerTestCase, TestRunner } from "vite-plus/test";

const flag = "number in the test";
const numbers = new WeakMap<Error, unknown>();
const waiting = new Set<unknown>();
const stacks: Array<Error> = [];
const { prototype } = chai.Assertion;
let together = false;

function isOurs(line: string): boolean {
  return !/\/node_modules\/(?:chai|vitest)\/|\/guard\/runner\.ts/u.test(line);
}

function isInTurn({ stack }: Error): boolean {
  const lines = (stack ?? "").split("\n").slice(1);

  const rest = lines.slice(lines.findIndex(isOurs));
  const end = rest.findIndex((line) => !isOurs(line));

  return end > 0 && !rest.slice(0, end).some((line) => line.includes("at async Promise."));
}

chai.util.overwriteMethod(
  prototype,
  "withTest",
  (next: (test: RunnerTestCase) => void) =>
    function withNumber(this: Chai.Assertion, test: RunnerTestCase) {
      together ||= waiting.size > 0;
      chai.util.flag(this, flag, stacks.push(new Error("made here")));

      return next.call(this, test);
    },
);

chai.util.overwriteMethod(
  prototype,
  "withContext",
  (next: (context: { poll?: boolean }) => void) =>
    function withPoll(this: Chai.Assertion, context: { poll?: boolean }) {
      const number: unknown = chai.util.flag(this, flag);

      if (context.poll === true && number !== undefined) {
        waiting.add(number);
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
        waiting.add(chai.util.flag(this, flag));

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

          if (number !== undefined) {
            waiting.delete(number);
          }

          return result;
        } catch (error) {
          if (error instanceof Error && number !== undefined) {
            numbers.set(error, number);
          }

          throw error;
        }
      },
  );
}

export default class extends TestRunner {
  override onBeforeTryTask(...args: Parameters<TestRunner["onBeforeTryTask"]>): void {
    together = false;
    waiting.clear();
    stacks.length = 0;
    super.onBeforeTryTask(...args);
  }

  async runTask(test: RunnerTestCase): Promise<void> {
    try {
      await TestRunner.getTestFn(test)();
    } catch (error) {
      const number = error instanceof Error ? numbers.get(error) : undefined;
      const [unsettled] = waiting;

      Object.assign(test.meta, {
        failedAssertion: number ?? unsettled ?? 0,
        together: together || !stacks.every(isInTurn),
      });

      throw error;
    }
  }
}
