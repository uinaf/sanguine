import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join, relative } from "node:path";

import { array, type InferOutput, object, parse, string } from "valibot";

import { run } from "./run.ts";
import type { Outcome } from "./verdict.ts";

const Report = object({
  testResults: array(
    object({
      name: string(),
      message: string(),
      assertionResults: array(
        object({
          ancestorTitles: array(string()),
          title: string(),
          status: string(),
          failureMessages: array(string()),
        }),
      ),
    }),
  ),
});

function splitTest(test: string): { file: string; titles: Array<string> } {
  const [file = "", ...titles] = test.split(" > ");

  return { file, titles };
}

function outcomeOf(
  { testResults }: InferOutput<typeof Report>,
  root: string,
  test: string,
): Outcome {
  const { file } = splitTest(test);
  const result = testResults.find(({ name }) => relative(root, name) === file);

  if (result === undefined) {
    return { tag: "could not run", why: `there is no test file ${file}` };
  }

  if (result.assertionResults.length === 0) {
    return { tag: "could not run", why: `${file} did not start: ${result.message}` };
  }

  const named = result.assertionResults.filter(
    ({ ancestorTitles, title }) => [file, ...ancestorTitles, title].join(" > ") === test,
  );

  const [found] = named;

  if (found === undefined || named.length > 1) {
    return { tag: "could not run", why: `${named.length} tests have the name "${test}"` };
  }

  if (found.status === "passed") {
    return { tag: "passed" };
  }

  return found.status === "failed"
    ? { tag: "failed", message: found.failureMessages.join("\n") }
    : { tag: "could not run", why: `"${test}" was ${found.status}` };
}

export async function runChecks(
  root: string,
  tests: Array<string>,
  limitMs: number,
): Promise<Map<string, Outcome>> {
  const folder = await mkdtemp(join(root, "../report-"));
  const file = join(folder, "report.json");
  const parts = tests.map(splitTest);

  const names = parts.map(({ titles }) =>
    titles.map((title) => RegExp.escape(title)).join("(?: > | )"),
  );

  const everywhere = (outcome: Outcome): Map<string, Outcome> =>
    new Map(tests.map((test) => [test, outcome]));

  try {
    const { ok, tooSlow, output } = await run(
      join(root, "node_modules/.bin/vp"),
      [
        ...["test", "run", ...new Set(parts.map((part) => part.file))],
        ...["--testNamePattern", `(?:${names.join("|")})$`],
        ...["--reporter=json", `--outputFile=${file}`, "--fsModuleCache=false"],
      ],
      { cwd: root, limitMs },
    );

    if (tooSlow) {
      return everywhere({ tag: "too slow", why: `the check ran longer than ${limitMs / 1000} s` });
    }

    const written = await readFile(file, "utf8").catch(() => undefined);

    if (written === undefined) {
      return everywhere({ tag: "could not run", why: `the tests gave no report: ${output}` });
    }

    const report = parse(Report, JSON.parse(written));
    const outcomes = new Map(tests.map((test) => [test, outcomeOf(report, root, test)]));

    return !ok && [...outcomes.values()].every(({ tag }) => tag === "passed")
      ? everywhere({ tag: "could not run", why: `something beside the tests failed: ${output}` })
      : outcomes;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
