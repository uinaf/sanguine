import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join, relative } from "node:path";

import {
  array,
  type GenericSchema,
  type InferOutput,
  object,
  optional,
  parse,
  picklist,
  string,
  unknown,
} from "valibot";

import { exit } from "../../tools/exit.ts";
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
  tests: array(object({ file: string(), name: string(), state: string(), errors: array(Failure) })),
});

export type Check =
  | { tag: "test"; file: string; name: string }
  | { tag: "script"; file: string; args: Array<string>; promise: string };

export type Outcome =
  | { tag: "passed" }
  | { tag: "refuted"; values: Values }
  | { tag: "broke"; why: string }
  | { tag: "too slow"; why: string };

export type Copy = { root: string; env: NodeJS.ProcessEnv };

export const isCheck =
  /(?:^|\/)tests?\/|\.test\.ts$|^lab\/guard\/(?!sample\/)|^lab\/sim\/|^model\//u;

function broke(why: string): Outcome {
  return { tag: "broke", why };
}

function readFailure(root: string, errors: Array<InferOutput<typeof Failure>>): Outcome {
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

  if (thrownIn === undefined || !isCheck.test(relative(root, thrownIn))) {
    return broke(`the assertion comes from ${thrownIn ?? "nowhere"}, which is not a check`);
  }

  if (expected === undefined || actual === undefined) {
    return broke(`the assertion has no two values to compare: ${message}`);
  }

  if ([expected, actual].some((each) => /\[(?:Array|Object)\]/u.test(each))) {
    return broke(`the test runner left out a part of the value. Compare a smaller one: ${message}`);
  }

  return {
    tag: "refuted",
    values:
      expected === actual && message.includes(" not ")
        ? { expected: `not ${expected}`, got: actual }
        : onlyDifferent(expected, actual),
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

  if (relative(root, test.file) !== file || test.name !== name) {
    return broke(`another test ran: ${relative(root, test.file)} > ${test.name}`);
  }

  if (beside.length > 0) {
    return broke(`something beside the test failed: ${beside.join("; ")}`);
  }

  if (test.state === "failed" && reason === "failed") {
    return readFailure(root, test.errors);
  }

  return test.state === "passed" && reason === "passed" && finished.code === exit.ok
    ? { tag: "passed" }
    : broke(`the test ended as "${test.state}" and the run as "${reason}": ${finished.output}`);
}

function readScript(
  promise: string,
  { code, output }: Finished,
  result: InferOutput<typeof Result>,
): Outcome {
  if (result.promise !== promise) {
    return broke(`the script gave a result for the promise "${result.promise}"`);
  }

  if (code !== (result.passed ? exit.ok : exit.failed)) {
    return broke(`the script ended with ${code}, which does not fit its result: ${output}`);
  }

  return result.passed
    ? { tag: "passed" }
    : { tag: "refuted", values: onlyDifferent(result.expected, result.got) };
}

async function readReport<Schema extends GenericSchema>(
  file: string,
  schema: Schema,
): Promise<InferOutput<Schema> | undefined> {
  const written = await readFile(file, "utf8").catch(() => undefined);

  return written === undefined ? undefined : parse(schema, JSON.parse(written));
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

    if (check.tag === "script") {
      const result = await readReport(file, Result);

      return result === undefined
        ? broke(`the script gave no result: ${finished.output}`)
        : readScript(check.promise, finished, result);
    }

    const report = await readReport(file, Report);

    return report === undefined
      ? broke(`the tests gave no report: ${finished.output}`)
      : readTest(root, check, finished, report);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
