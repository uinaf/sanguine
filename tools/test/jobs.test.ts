import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { promisify } from "node:util";

import { array, type GenericSchema, lazy, object, optional, parse, record, string } from "valibot";
import { expect, test } from "vite-plus/test";

import { root } from "../built.ts";

const run = promisify(execFile);
const vp = join(root, "node_modules/.bin/vp");

const readWorkflow = (name: string): Promise<string> =>
  readFile(join(root, `.github/workflows/${name}.yml`), "utf8");

const workflow = await readWorkflow("ci");
const afterMerge = await readWorkflow("after-merge");

type Step = {
  program?: string | undefined;
  args?: Array<string> | undefined;
  plan?: Plan | undefined;
};

type Plan = Record<string, { package: string; steps: Array<Step> }>;

const Plan: GenericSchema<Plan> = record(
  string(),
  object({
    package: string(),
    steps: array(
      object({
        program: optional(string()),
        args: optional(array(string())),
        plan: optional(lazy(() => Plan)),
      }),
    ),
  }),
);

const stepsOf = (plan: Plan): Array<string> =>
  Object.values(plan).flatMap(({ package: place, steps }) =>
    steps.flatMap(({ program = "", args = [], plan: inner }) =>
      inner === undefined ? [`${place}: ${[program, ...args].join(" ")}`] : stepsOf(inner),
    ),
  );

const testing = /^\.: \S*\/node \S*\/vitest\.mjs run ?/u;

async function readScript(script: string) {
  const { stdout } = await run(vp, ["run", "--dry-run", "--json", script], { cwd: root });
  const steps = [...new Set(stepsOf(parse(object({ plan: Plan }), JSON.parse(stdout)).plan))];
  const tests = steps.filter((step) => testing.test(step));

  return {
    others: steps.filter((step) => !testing.test(step)),
    tests: tests.map((step) => step.replace(testing, "").split(" ").filter(Boolean)),
  };
}

function find(pattern: RegExp, text = workflow): string {
  const [, found] = pattern.exec(text) ?? [];

  if (found === undefined) {
    throw new Error(`the workflow has no ${pattern}`);
  }

  return found;
}

const list = /^ {2}checks:\n {4}strategy:\n.*\n.*\n {8}part: \[(.+)\]$/mu;

const jobs = find(/^ {8}part:\n((?: {10}- [\w-]+\n)+)/mu)
  .trim()
  .split(/\s*-\s+/u)
  .slice(1);

const whole = await readScript("verify");
const parts = await Promise.all(jobs.map((job) => readScript(`verify:${job}`)));

async function filesOf(args: Array<string>, folder: string): Promise<Array<string>> {
  const { stdout } = await run(vp, ["test", "list", ...args, "--filesOnly", "--json"], {
    cwd: folder,
  });

  return parse(array(object({ file: string() })), JSON.parse(stdout)).map(({ file }) =>
    relative(folder, file),
  );
}

const filesOfAll = async (folder: string): Promise<Array<string>> => {
  const lists = await Promise.all(
    parts.flatMap(({ tests }) => tests).map((args) => filesOf(args, folder)),
  );

  return lists.flat().toSorted();
};

test("the jobs together do all that `pnpm verify` does", () => {
  expect(jobs).toContain("judge");
  expect(jobs).toContain("sim-commands");
  expect(new Set(jobs).size).toBe(jobs.length);
  expect(find(list, afterMerge)).toBe("breaks-1, breaks-2, breaks-3");

  for (const each of [workflow, afterMerge]) {
    expect(find(/^ {8}run: pnpm run "verify:(.+)"$/mu, each)).toBe("$PART");
  }

  const comparison = whole.others.find((step) => step.includes(" model/src/main.ts --core "));
  expect(comparison).toBeDefined();
  const commands = parts.flatMap(({ others }) => others);
  const shards = commands.filter((step) => step.startsWith(`${comparison} --part `));

  expect(shards).toEqual([1, 2, 3, 4, 5].map((part) => `${comparison} --part ${part}/5`));
  const stories = whole.others.find((step) => step.endsWith(" daily.ts --verify"));
  expect(stories).toBeDefined();
  const runs = commands.filter((step) => step.startsWith(`${stories} --part `));
  expect(runs).toEqual([1, 2, 3].map((part) => `${stories} --part ${part}/3`));
  const split = new Set([...shards, ...runs]);
  expect([...new Set(commands.filter((step) => !split.has(step)))].toSorted()).toEqual(
    [
      ...whole.others.filter((step) => step !== comparison && step !== stories),
      `.: ${process.execPath} tools/setup.ts --runtime`,
    ].toSorted(),
  );
});

test("every test file runs in exactly one job", async () => {
  expect(whole.tests).toEqual([[]]);
  expect(await filesOfAll(root)).toEqual((await filesOf([], root)).toSorted());
});

test("only jobs that need the codec build it, and programs still checks Blood", () => {
  const jobsWith = (command: string) =>
    jobs.filter((_, index) => parts[index]?.others.some((step) => step.endsWith(command)));

  expect(jobsWith("build.ts codec").toSorted()).toEqual(["lab", "programs", "schema", "tooling"]);
  expect(jobsWith("pinned.ts blood check")).toContain("programs");
  expect(jobsWith("pinned.ts blood lint")).toContain("programs");
  expect(jobsWith("build.ts core")).toEqual(jobs);
});

test("a test in a new folder runs in exactly one job", async () => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "sanguine-jobs-")));

  const files = [
    "apps/new/a.test.ts",
    "blood-lint/a.test.ts",
    "examples/board/test/journey.test.ts",
    "examples/main-demo/test/commits.test.ts",
    "examples/main-demo/test/kill.test.ts",
    "examples/new/a.test.ts",
    "lab/a.test.ts",
    "lab/bench/test/a.test.ts",
    "lab/guard/test/a.test.ts",
    "lab/new/test/a.test.ts",
    "lab/panel/a.test.ts",
    "lab/sim/a.test.ts",
    "lab/sim/test/exits.guard.test.ts",
    "lab/sim/test/exits.holds.test.ts",
    "lab/sim/test/exits.new.test.ts",
    "lab/sim/test/exits.test.ts",
    "lab/states/a.test.ts",
    "lab/test/a.test.ts",
    "lab/test/browser.test.ts",
    "lab/test/leave.test.ts",
    "lab/test/new/a.test.ts",
    "labs/a.test.ts",
    "model/a.test.ts",
    "model/new/deep/a.test.ts",
    "model/protocol/a.test.ts",
    "models/a.test.ts",
    "new/a.disk.test.ts",
    "new/a.test.ts",
    "new/model/a.test.ts",
    "new/tools/blood-lint/a.test.ts",
    "packages/client/a.test.ts",
    "packages/cloudflare/a.test.ts",
    "packages/journal/a.test.ts",
    "packages/room/a.test.ts",
    "packages/room/b.disk.test.ts",
    "packages/server/a.test.ts",
    "packages/server/full.disk.test.ts",
    "tools/blood-lint/new/a.test.ts",
    "tools/blood-lints/a.test.ts",
    "tools/new/a.test.ts",
    "tools/pack/test/a.test.ts",
    "tools/pack/test/starter-app.test.ts",
    "tools/pack/test/starter-festival.test.ts",
    "tools/schema/a.test.ts",
    "tools/test/a.test.ts",
    "top.test.ts",
  ];

  try {
    await writeFile(join(folder, "package.json"), '{ "name": "new", "private": true }');
    await writeFile(
      join(folder, "vite.config.ts"),
      'export default { test: { include: ["**/*.test.ts"] } };',
    );
    await Promise.all(
      files.map(async (file) => {
        await mkdir(dirname(join(folder, file)), { recursive: true });
        await writeFile(join(folder, file), "");
      }),
    );
    expect(await filesOfAll(folder)).toEqual(files);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("`verify` needs every other job, and each of them must succeed", async () => {
  const [, all = ""] = workflow.split("\njobs:\n");
  const names = [...all.matchAll(/^ {2}(\S+):$/gmu)].map(([, name = ""]) => name);
  const needs = find(/^ {2}verify:\n {4}needs: \[(.+)\]\n {4}if: always\(\)$/mu).split(", ");

  expect([...needs, "verify"].toSorted()).toEqual(names.toSorted());
  expect(find(/^ {10}RESULTS: (.+)$/mu)).toBe("${{ join(needs.*.result, ' ') }}");

  const command = find(/^ {10}(test "\$RESULTS" = .+)$/mu);

  const passes = (results: Array<string>): Promise<boolean> =>
    run("bash", ["-e", "-c", command], { env: { RESULTS: results.join(" ") } }).then(
      () => true,
      () => false,
    );

  const good = needs.map(() => "success");

  expect(await passes(good), "when all succeed").toBe(true);

  for (const [index, name] of needs.entries()) {
    for (const result of ["failure", "cancelled", "skipped", ""]) {
      expect(await passes(good.with(index, result)), `${name}: ${result}`).toBe(false);
    }
  }
});
