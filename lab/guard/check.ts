import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join, relative } from "node:path";

import {
  array,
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

const Failure = object({
  name: string(),
  message: string(),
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
      errors: array(Failure),
    }),
  ),
});

export type Check =
  | { tag: "test"; file: string; name: string }
  | { tag: "script"; file: string; args: Array<string>; promise: string };

export type Outcome =
  | { tag: "passed" }
  | { tag: "refuted"; why: string; from: string }
  | { tag: "broke"; why: string }
  | { tag: "too slow"; why: string };

export type Copy = { root: string; env: NodeJS.ProcessEnv };

function broke(why: string): Outcome {
  return { tag: "broke", why };
}

function readFailure(root: string, errors: Array<InferOutput<typeof Failure>>): Outcome {
  const crash = errors.find(({ name, code }) => name !== "AssertionError" || code !== undefined);
  const [error] = errors;

  if (crash !== undefined) {
    return broke(`no assertion failed, but the code threw ${crash.name}: ${crash.message}`);
  }

  return error?.thrownIn === undefined
    ? broke(`nobody knows where the assertion failed: ${error?.message}`)
    : { tag: "refuted", why: error.message, from: relative(root, error.thrownIn) };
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
    : { tag: "refuted", why: `expected ${result.expected}, got ${result.got}`, from: file };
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
      return { tag: "too slow", why: finished.output };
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
