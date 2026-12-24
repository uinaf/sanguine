import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

import { CouldNotRun } from "../../tools/exit.ts";
import type { Break } from "./break.ts";
import { type Check, type Copy, type Outcome, runCheck } from "./check.ts";
import { type Base, compilerSource, fingerprint, withCopy } from "./copy.ts";
import { onePath } from "./one-path.ts";
import { mayBreak } from "./promises.ts";
import { type Finished, run } from "./run.ts";
import { judge, type Verdict } from "./verdict.ts";

const limitMs = 180_000;

const builds = [
  {
    task: "@sanguine.build/blood#build",
    sources: "blood/",
    output: "blood/dist",
    stores: ["blood/.blood", ".cache/blood"],
  },
  {
    task: "@sanguine.build/guard#build",
    sources: "lab/guard/sample/",
    output: "lab/guard/sample/dist",
    stores: ["lab/guard/sample/.blood", ".cache/blood"],
  },
  {
    task: "@sanguine.build/blood-lint#build",
    sources: "tools/blood-lint/parser/",
    output: "tools/blood-lint/dist",
    stores: [".cache/blood"],
  },
];

type Build = (typeof builds)[number];

async function remove(root: string, paths: Array<string>): Promise<void> {
  await Promise.all(paths.map((path) => rm(join(root, path), { recursive: true, force: true })));
}

async function buildCold({ root, env }: Copy, { task, output, stores }: Build): Promise<Finished> {
  await remove(root, [output, ...stores]);

  const built = await run(
    join(root, "node_modules/.bin/vp"),
    ["run", "--ignore-depends-on", "--no-cache", task],
    { cwd: root, env, limitMs },
  );

  await remove(root, stores);

  return built;
}

async function buildAll(copied: Copy): Promise<Array<string>> {
  const prints: Array<string> = [];

  for (const build of builds) {
    const built = await buildCold(copied, build);

    if (!built.ok) {
      throw new CouldNotRun(`the unbroken code does not build: ${built.output}`);
    }

    prints.push(await fingerprint(join(copied.root, build.output)));
  }

  return prints;
}

export async function buildGood(base: Base): Promise<void> {
  await withCopy(base, async (second) => {
    const [mine, theirs] = await Promise.all([
      buildAll({ ...second, root: base.tree }),
      buildAll(second),
    ]);

    const different = builds.find((_, index) => mine[index] !== theirs[index]);

    if (different !== undefined) {
      throw new CouldNotRun(
        `two builds of the same code differ in ${different.output}, so nobody can tell whether a break is in one`,
      );
    }
  });
  await remove(base.tree, [compilerSource]);
}

async function apply(
  { root, env }: Copy,
  { tree }: Base,
  { file, promise, check }: Break,
): Promise<{ touched: Array<string> } | { problem: string }> {
  const patch = await readFile(file, "utf8");
  const listed = await run("git", ["apply", "--numstat", file], { cwd: root, env, limitMs });
  const named = listed.output.split("\n").map((line) => line.split("\t")[2] ?? "");

  if (!listed.ok || named.includes("")) {
    return { problem: `git cannot read the patch: ${listed.output}` };
  }

  if (/^(?:rename|copy) from /mu.test(patch)) {
    return { problem: "a break must not rename a file" };
  }

  const touched = named.map((path) => onePath(path));
  const forbidden = touched.find((path) => path === check.file || !mayBreak(promise, path));

  if (forbidden !== undefined) {
    return {
      problem: `a break may only change code that we ship, and not its own check: ${forbidden}`,
    };
  }

  const applied = await run("git", ["apply", "--verbose", file], { cwd: root, env, limitMs });

  if (!applied.ok) {
    return { problem: `the patch does not apply: ${applied.output}` };
  }

  if (/\b(?:offset|fuzz|reduced)\b/u.test(applied.output)) {
    return { problem: `the patch is for other lines, so make it again: ${applied.output}` };
  }

  for (const path of touched) {
    const [before, after] = await Promise.all(
      [tree, root].map((each) => readFile(join(each, path), "utf8").catch(() => undefined)),
    );

    if (before === after) {
      return { problem: `the patch did not change ${path}` };
    }
  }

  return { touched };
}

async function rebuild(copied: Copy, { tree }: Base, build: Build): Promise<Verdict | undefined> {
  const { ok, tooSlow, output } = await buildCold(copied, build);

  if (tooSlow) {
    return { tag: "too slow", why: `the build ran longer than ${limitMs / 1000} s` };
  }

  if (!ok) {
    return { tag: "does not build", why: output };
  }

  const [broken, good] = await Promise.all(
    [copied.root, tree].map((root) => fingerprint(join(root, build.output))),
  );

  return broken === good
    ? { tag: "could not run", why: `the broken ${build.output} is the same as the good one` }
    : undefined;
}

function findProjects(root: string, touched: Array<string>): Array<string> {
  const above = (folder: string): string =>
    folder === "." || existsSync(join(root, folder, "tsconfig.json"))
      ? folder
      : above(dirname(folder));

  return [
    ...new Set(touched.flatMap((path) => (path.endsWith(".ts") ? [above(dirname(path))] : []))),
  ];
}

async function checkTypes({ root, env }: Copy, project: string): Promise<Verdict | undefined> {
  const { ok, tooSlow, output } = await run(
    join(root, "node_modules/.bin/tsc"),
    [
      ...["--noEmit", "--project", project],
      ...["--noUnusedLocals", "false", "--noUnusedParameters", "false"],
    ],
    { cwd: root, env, limitMs },
  );

  return ok
    ? undefined
    : { tag: tooSlow ? "too slow" : "does not build", why: `types in ${project}: ${output}` };
}

function remember<Key, Value>(ask: (key: Key) => Promise<Value>): (key: Key) => Promise<Value> {
  const known = new Map<string, Promise<Value>>();

  return (key) => {
    const name = JSON.stringify(key);
    const value = known.get(name) ?? ask(key);

    known.set(name, value);

    return value;
  };
}

export type Good = {
  check: (check: Check) => Promise<Outcome>;
  types: (project: string) => Promise<Verdict | undefined>;
};

export function runGood(base: Base): Good {
  return {
    check: remember((check) => withCopy(base, (copied) => runCheck(copied, check, limitMs))),
    types: remember((project) => withCopy(base, (copied) => checkTypes(copied, project))),
  };
}

export async function tryBreak(base: Base, good: Good, planted: Break): Promise<Verdict> {
  const before = await good.check(planted.check);

  if (before.tag !== "passed") {
    const why = before.tag === "refuted" ? `it got ${before.values.got}` : before.why;

    return { tag: "could not run", why: `the same check fails without the break: ${why}` };
  }

  return withCopy(base, async (copied) => {
    const applied = await apply(copied, base, planted);

    if ("problem" in applied) {
      return { tag: "could not run", why: applied.problem };
    }

    const { touched } = applied;

    for (const build of builds) {
      const verdict = touched.some(
        (path) => path.startsWith(build.sources) && path.endsWith(".blood"),
      )
        ? await rebuild(copied, base, build)
        : undefined;

      if (verdict !== undefined) {
        return verdict;
      }
    }

    for (const project of findProjects(copied.root, touched)) {
      const unbroken = await good.types(project);

      if (unbroken !== undefined) {
        return { tag: "could not run", why: `without the break: ${unbroken.why}` };
      }

      const mistake = await checkTypes(copied, project);

      if (mistake !== undefined) {
        return mistake;
      }
    }

    const outcome = await runCheck(copied, planted.check, limitMs);

    return outcome.tag === "refuted" && mayBreak(planted.promise, outcome.from)
      ? { tag: "another reason", why: `the assertion comes from ${outcome.from}, not from a check` }
      : judge(outcome, planted.values);
  });
}
