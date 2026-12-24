import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join, relative } from "node:path";

import {
  array,
  type InferOutput,
  number,
  object,
  optional,
  parse,
  picklist,
  string,
  unknown,
} from "valibot";

import { exit } from "../../tools/exit.ts";
import { onePath } from "./one-path.ts";
import { Result } from "./result.ts";
import { type Finished, run } from "./run.ts";
import { onlyDifferent, type Values } from "./values.ts";

const Failure = object({
  name: string(),
  message: string(),
  expected: optional(string()),
  actual: optional(string()),
  code: optional(unknown()),
  thrownIn: optional(string()),
});

const Report = object({
  reason: picklist(["passed", "failed", "interrupted"]),
  beside: array(string()),
  tests: array(
    object({
      file: string(),
      name: string(),
      state: string(),
      meta: object({
        failedAssertion: optional(number()),
        order: optional(picklist(["in turn", "at once", "unknown", "unknown runner"])),
      }),
      errors: array(Failure),
    }),
  ),
});

export type Check =
  | { tag: "test"; file: string; name: string }
  | { tag: "script"; file: string; args: Array<string>; promise: string };

export type Outcome =
  | { tag: "passed" }
  | { tag: "refuted"; values: Values; from: string }
  | { tag: "broke"; why: string }
  | { tag: "could not run"; why: string; from: string }
  | { tag: "too slow"; why: string };

export type Copy = { root: string; env: NodeJS.ProcessEnv };

const noProof = {
  "at once":
    "assertions of this test run at once, so nobody knows which one fails first. Collect the results first, then expect them one after the other in the test",
  unknown:
    "the stack of an assertion does not lead back to the test, so nothing proves when it ran. Await each helper at once, and expect nothing in a timer or an event. If the first await of the test has nothing to wait for, write await expect(promise).resolves",
  "unknown runner":
    "the guard does not find the test runner of Vitest in the stack, so it has no proof for any test. A new version may have renamed the module: see lab/guard/order.ts",
};

function broke(why: string): Outcome {
  return { tag: "broke", why };
}

function readFailure(
  root: string,
  errors: Array<InferOutput<typeof Failure>>,
  { failedAssertion: assertion, order }: InferOutput<typeof Report>["tests"][number]["meta"],
): Outcome {
  const [error] = errors;

  if (error === undefined || errors.length > 1) {
    return broke(
      `the test must fail once, and it failed ${errors.length} times: ${errors.map(({ message }) => message).join("; ")}`,
    );
  }

  const { name, message, expected, actual, code, thrownIn } = error;

  if (name !== "AssertionError" || code !== undefined) {
    return broke(`no assertion failed, but the code threw ${name}: ${message}`);
  }

  if (thrownIn === undefined) {
    return broke(`nobody knows where the assertion failed: ${message}`);
  }

  const from = onePath(relative(root, thrownIn));

  if (assertion === undefined) {
    return {
      from,
      tag: "could not run",
      why: `the assertion is not in the test itself, or it is an expect.soft. Write a plain expect(...) in the body of the test, not in a hook: ${message}`,
    };
  }

  if (assertion === 0) {
    return {
      from,
      tag: "could not run",
      why: `the assertion has no number, so another one could fail in its place. Write it with expect, not with assert: ${message}`,
    };
  }

  if (order !== "in turn") {
    return { from, tag: "could not run", why: `${noProof[order ?? "unknown"]}: ${message}` };
  }

  if (expected === undefined || actual === undefined) {
    return broke(`the assertion has no two values to compare: ${message}`);
  }

  if ([expected, actual].some((each) => /\[(?:Array|Object)\]/u.test(each))) {
    return broke(`the test runner left out a part of the value. Compare a smaller one: ${message}`);
  }

  const { expected: wanted, got } =
    expected === actual && message.includes(" not ")
      ? { expected: `not ${expected}`, got: actual }
      : onlyDifferent(expected, actual);

  return {
    tag: "refuted",
    values: { expected: `assertion ${assertion}, ${wanted}`, got },
    from,
  };
}

function readTest(
  root: string,
  { file, name }: { file: string; name: string },
  finished: Finished,
  { reason, beside, tests }: InferOutput<typeof Report>,
): Outcome {
  const [test] = tests;

  if (test === undefined || tests.length > 1) {
    return broke(`${tests.length} tests ran for the name "${name}"`);
  }

  if (onePath(relative(root, test.file)) !== file || test.name !== name) {
    return broke(`another test ran: ${relative(root, test.file)} > ${test.name}`);
  }

  if (beside.length > 0) {
    return broke(`something beside the test failed: ${beside.join("; ")}`);
  }

  if (test.state === "failed" && reason === "failed") {
    return readFailure(root, test.errors, test.meta);
  }

  return test.state === "passed" && reason === "passed" && finished.code === exit.ok
    ? { tag: "passed" }
    : broke(`the test ended as "${test.state}" and the run as "${reason}": ${finished.output}`);
}

function readScript(
  { file, promise }: { file: string; promise: string },
  { code, output }: Finished,
  written: string,
): Outcome {
  const lines = written.split("\n").filter((line) => line !== "");
  const [line] = lines;

  if (line === undefined || lines.length > 1) {
    return broke(`the script gave ${lines.length} results, and it must give one: ${output}`);
  }

  const result = parse(Result, JSON.parse(line));

  if (result.promise !== promise) {
    return broke(`the script gave a result for the promise "${result.promise}"`);
  }

  if (code !== (result.passed ? exit.ok : exit.promiseBroken)) {
    return broke(`the script ended with ${code}, which does not fit its result: ${output}`);
  }

  return result.passed
    ? { tag: "passed" }
    : { tag: "refuted", values: onlyDifferent(result.expected, result.got), from: file };
}

export async function runCheck(
  { root, env }: Copy,
  check: Check,
  limitMs: number,
): Promise<Outcome> {
  const folder = await mkdtemp(join(root, "../report-"));
  const file = join(folder, "report.json");

  const [command, args] =
    check.tag === "script"
      ? [process.execPath, [check.file, ...check.args]]
      : [
          join(root, "node_modules/.bin/vp"),
          [
            ...["test", "run", check.file, "--retry=0", "--fsModuleCache=false"],
            "--testNamePattern",
            `^\\s*${check.name
              .split(" > ")
              .map((title) => RegExp.escape(title))
              .join("(?: > | )")}$`,
            `--reporter=${join(import.meta.dirname, "reporter.ts")}`,
          ],
        ];

  try {
    const finished = await run(command, args, {
      cwd: root,
      env: { ...env, GUARD_REPORT: file },
      limitMs,
    });

    if (finished.tooSlow) {
      return { tag: "too slow", why: `the check ran longer than ${limitMs / 1000} s` };
    }

    const written = await readFile(file, "utf8").catch(() => "");

    if (check.tag === "script") {
      return readScript(check, finished, written);
    }

    return written === ""
      ? broke(`the tests gave no report: ${finished.output}`)
      : readTest(root, check, finished, parse(Report, JSON.parse(written)));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
