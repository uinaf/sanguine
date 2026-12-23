import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { cacheFolder } from "../../tools/toolchain.ts";
import { CouldNotRun } from "../../tools/exit.ts";
import type { Break } from "./break.ts";
import { runChecks } from "./check.ts";
import { run } from "./run.ts";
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
];

type Build = (typeof builds)[number];

export type Desk = { root: string };

const isCheck = /(?:^|\/)tests?\/|\.test\.ts$|^lab\/guard\/(?!sample\/)/u;

async function must(command: string, args: Array<string>, cwd: string): Promise<string> {
  const { ok, output } = await run(command, args, { cwd, limitMs });

  if (!ok) {
    throw new CouldNotRun(`${command} ${args.join(" ")} failed: ${output}`);
  }

  return output;
}

async function copy(from: string, to: string, paths: Array<string>): Promise<void> {
  await Promise.all(
    paths.map(async (path) => {
      await rm(join(to, path), { recursive: true, force: true });

      if (existsSync(join(from, path))) {
        await mkdir(dirname(join(to, path)), { recursive: true });
        await cp(join(from, path), join(to, path), { recursive: true });
      }
    }),
  );
}

async function fingerprint(folder: string): Promise<string> {
  const files = await readdir(folder, { recursive: true, withFileTypes: true });
  const hash = createHash("sha256");

  for (const file of files
    .filter((each) => each.isFile())
    .map((each) => join(each.parentPath, each.name))
    .toSorted()) {
    hash.update(`${relative(folder, file)}\0`).update(await readFile(file));
  }

  return hash.digest("hex");
}

async function buildCold({ root }: Desk, { task, output, stores }: Build) {
  await copy("/dev/null", root, [output, ...stores]);

  return run(
    join(root, "node_modules/.bin/vp"),
    ["run", "--ignore-depends-on", "--no-cache", task],
    { cwd: root, limitMs },
  );
}

export async function setUpDesk(source: string, root: string): Promise<Desk> {
  const listed = await must(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    source,
  );

  await copy(
    source,
    root,
    listed.split("\0").filter((path) => path !== ""),
  );
  await mkdir(cacheFolder(root), { recursive: true });
  await symlink(join(cacheFolder(source), "toolchain"), join(cacheFolder(root), "toolchain"));
  await must("pnpm", ["install", "--offline", "--frozen-lockfile"], root);

  return { root };
}

export async function shareBuilds(good: Desk, desks: Array<Desk>): Promise<void> {
  await Promise.all(
    desks.map((desk) =>
      copy(
        good.root,
        desk.root,
        builds.map(({ output }) => output),
      ),
    ),
  );
}

export async function buildGood(good: Desk, other: Desk): Promise<void> {
  for (const build of builds) {
    for (const desk of [good, other]) {
      const built = await buildCold(desk, build);

      if (!built.ok) {
        throw new CouldNotRun(`the unbroken code does not build: ${built.output}`);
      }
    }

    const [first, second] = [good, other].map(({ root }) => fingerprint(join(root, build.output)));

    if ((await first) !== (await second)) {
      throw new CouldNotRun(
        `two builds of the same code differ in ${build.output}, so nobody can tell whether a break is in one`,
      );
    }
  }
}

async function plant(desk: Desk, good: Desk, file: string, touched: Array<string>) {
  const applied = await run("git", ["apply", file], { cwd: desk.root, limitMs });

  if (!applied.ok) {
    return { tag: "could not run", why: `the patch does not apply: ${applied.output}` } as const;
  }

  for (const path of touched) {
    const [before, after] = await Promise.all(
      [good, desk].map(({ root }) => readFile(join(root, path), "utf8").catch(() => undefined)),
    );

    if (before === after) {
      return { tag: "could not run", why: `the patch did not change ${path}` } as const;
    }
  }

  return undefined;
}

async function rebuild(desk: Desk, good: Desk, build: Build): Promise<Verdict | undefined> {
  const { ok, tooSlow, output } = await buildCold(desk, build);

  if (tooSlow) {
    return { tag: "too slow", why: `the build ran longer than ${limitMs / 1000} s` };
  }

  if (!ok) {
    return { tag: "does not build", why: output };
  }

  const [broken, unbroken] = await Promise.all(
    [desk, good].map(({ root }) => fingerprint(join(root, build.output))),
  );

  return broken === unbroken
    ? { tag: "could not run", why: `the broken ${build.output} is the same as the good one` }
    : undefined;
}

export async function listTouched(file: string): Promise<Array<string>> {
  const { ok, output } = await run("git", ["apply", "--numstat", file], { cwd: tmpdir(), limitMs });
  const touched = output.split("\n").map((line) => line.split("\t")[2] ?? "");

  return ok && !touched.includes("") ? touched : [];
}

function findProjects({ root }: Desk, touched: Array<string>): Array<string> {
  const above = (folder: string): string =>
    folder === "." || existsSync(join(root, folder, "tsconfig.json"))
      ? folder
      : above(dirname(folder));

  return [
    ...new Set(touched.flatMap((path) => (path.endsWith(".ts") ? [above(dirname(path))] : []))),
  ];
}

async function checkTypes({ root }: Desk, projects: Array<string>): Promise<Verdict | undefined> {
  for (const project of projects) {
    const { ok, tooSlow, output } = await run(
      join(root, "node_modules/.bin/tsc"),
      [
        ...["--noEmit", "--project", project],
        ...["--noUnusedLocals", "false", "--noUnusedParameters", "false"],
      ],
      { cwd: root, limitMs },
    );

    if (!ok) {
      return {
        tag: tooSlow ? "too slow" : "does not build",
        why: `types in ${project}: ${output}`,
      };
    }
  }

  return undefined;
}

export async function requireGoodTypes(good: Desk, touched: Array<string>): Promise<void> {
  const problem = await checkTypes(good, findProjects(good, touched));

  if (problem !== undefined) {
    throw new CouldNotRun(`the unbroken code has a problem: ${problem.why}`);
  }
}

export async function tryBreak(desk: Desk, good: Desk, planted: Break): Promise<Verdict> {
  const patch = await readFile(planted.file, "utf8");

  const listed = await run("git", ["apply", "--numstat", planted.file], {
    cwd: desk.root,
    limitMs,
  });

  const touched = listed.output.split("\n").map((line) => line.split("\t")[2] ?? "");

  if (!listed.ok || touched.includes("")) {
    return { tag: "could not run", why: `git cannot read the patch: ${listed.output}` };
  }

  if (/^(?:rename|copy) from /mu.test(patch)) {
    return { tag: "could not run", why: "a break must not rename a file" };
  }

  const check = touched.find((path) => isCheck.test(path));

  if (check !== undefined) {
    return { tag: "could not run", why: `a break must not change a check, and ${check} is one` };
  }

  const affected = builds.filter(({ sources }) =>
    touched.some((path) => path.startsWith(sources) && path.endsWith(".blood")),
  );

  try {
    const problem = await plant(desk, good, planted.file, touched);

    if (problem !== undefined) {
      return problem;
    }

    for (const build of affected) {
      const verdict = await rebuild(desk, good, build);

      if (verdict !== undefined) {
        return verdict;
      }
    }

    const mistake = await checkTypes(desk, findProjects(desk, touched));

    if (mistake !== undefined) {
      return mistake;
    }

    const outcome = (await runChecks(desk.root, [planted.test], limitMs)).get(planted.test);

    return judge(
      outcome ?? { tag: "could not run", why: "the check gave no result" },
      planted.message,
    );
  } finally {
    await copy(good.root, desk.root, [...touched, ...affected.map(({ output }) => output)]);
  }
}
