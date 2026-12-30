import { existsSync } from "node:fs";
import { chmod, link, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, test, vi } from "vite-plus/test";

import { programs } from "../../../blood/vite.config.ts";
import { exit } from "../../../tools/exit.ts";
import { parseBreak, readBreak, type Reading } from "../break.ts";
import { copySources, fingerprint, must, requireUntouched, stampOf, withCopy } from "../copy.ts";
import { checkNames, findBare, readContract } from "../list.ts";
import { chooseJobs } from "../jobs.ts";
import { type Build, buildAll, buildCold } from "../plant.ts";
import { mayBreak } from "../promises.ts";
import { findPrograms } from "../programs.ts";
import { run } from "../run.ts";
import { exitCode, judge } from "../verdict.ts";

const contract = await readContract(join(import.meta.dirname, "../../.."));

const lines = {
  Break: "A repeated edit is stored again",
  Promise: "no-edit-twice",
  Rule: "E3, rules 1, SPEC 4, #39",
  Test: "packages/room/test/room.test.ts > a repeat > gets its first answer",
};

function write(changes: Partial<Record<string, string>> = {}): string {
  const head = Object.entries({ ...lines, ...changes })
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");

  return `${head}\n\n--- a/room.ts\n+++ b/room.ts\nWrong: line\n`;
}

function read(changes: Partial<Record<string, string>> = {}, folder = "breaks"): Reading {
  return checkNames(parseBreak(`${folder}/twice.patch`, write(changes)), contract);
}

test("reads what a break says about itself", () => {
  expect(read()).toMatchObject({
    tag: "read",
    planted: {
      name: "twice",
      promise: "no-edit-twice",
      rules: ["E3", "rules 1", "SPEC 4", "#39"],
      check: { file: "packages/room/test/room.test.ts", name: "a repeat > gets its first answer" },
      expect: undefined,
    },
  });
  expect(read({ Test: undefined, Script: "model/src/main.ts --seed 7" })).toMatchObject({
    tag: "read",
    planted: {
      check: { tag: "script", file: "model/src/main.ts", args: ["--seed", "7"] },
    },
  });
});

test.each([
  ["no rule", { Rule: undefined }, "each once"],
  ["no check", { Test: undefined }, "one line Test or one line Script"],
  ["two checks", { Script: "model/src/main.ts" }, "one line Test or one line Script"],
  ["a test without a file", { Test: "gets its first answer" }, "must look like"],
  ["an unknown line", { Reason: "none" }, "each once"],
  ["an unknown promise", { Promise: "all-is-well" }, 'no promise "all-is-well"'],
  ["the promise of the controls", { Promise: "the-sample-works" }, "no promise"],
  ["an unknown rule", { Rule: "E3, E99" }, 'no rule "E99"'],
  ["an unknown section", { Rule: "SPEC 99" }, 'no rule "SPEC 99"'],
  ["a result that it chooses itself", { Expect: "survived" }, "nothing else may have it"],
])("does not read a break with %s", (_, changes, why) => {
  expect(read(changes)).toMatchObject({ tag: "unreadable", why: expect.stringContaining(why) });
});

const root = join(import.meta.dirname, "../../..");

test("only a control may say what it expects, and it proves no promise", () => {
  const control = { Expect: "survived", Promise: "the-sample-works" };

  expect(read(control, "controls").tag).toBe("read");
  expect(read({ Promise: "the-sample-works" }, "controls").tag).toBe("unreadable");
  expect(read({ Expect: "survived" }, "controls").tag).toBe("unreadable");
});

test("the name of a break ends with .patch", async () => {
  expect(await readBreak("breaks/again.pach")).toMatchObject({
    tag: "unreadable",
    why: expect.stringContaining("must end with .patch"),
  });
});

test("a promise without a break is named", () => {
  const planted = [read()].flatMap((each) => (each.tag === "read" ? [each.planted] : []));
  const names = findBare(planted).map((each) => (each.tag === "read" ? "" : each.name));

  expect(names).toContain("saved-stays-saved");
  expect(names).not.toContain("no-edit-twice");
});

test("a build is the same when only its stamp differs", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-print-"));

  const printWith = async (name: string, text: string): Promise<string> => {
    await writeFile(join(folder, name), text);

    return fingerprint(folder);
  };

  const first = await printWith("core.wasm", "one");

  const others = [await printWith("core.stamp", "one"), await printWith("core.wasm", "two")];

  await rm(folder, { recursive: true, force: true });
  expect(others.map((print) => (print === first ? "the same" : "another"))).toEqual([
    "the same",
    "another",
  ]);
});

test("only an assertion that failed is a catch", () => {
  expect(judge({ tag: "refuted", from: "", why: "expected 1, got 2" }).tag).toBe("caught");
  expect(judge({ tag: "broke", why: "expected 1, got 2" }).tag).toBe("another reason");
  expect(judge({ tag: "passed" }).tag).toBe("survived");
  expect(judge({ tag: "too slow", why: "" }).tag).toBe("too slow");
});

test("a break may change only code that we ship, or the code that its own promise names", () => {
  expect(mayBreak("same-canvas", "packages/client/src/client.ts")).toBe(true);
  expect(mayBreak("same-canvas", "blood/core/view.blood")).toBe(true);
  expect(mayBreak("same-canvas", "packages/testing/src/app.ts")).toBe(true);
  expect(mayBreak("licenses-fit", "tools/license-policy.ts")).toBe(true);

  for (const path of [
    "tools/license-policy.ts",
    "tools/exit.ts",
    "packages/client/test/client.test.ts",
    "packages/client/package.json",
    "packages/testing/src/suite.ts",
    "blood/core/package.blood",
    "blood/schema-check/check.blood",
    "lab/guard/check.ts",
    "lab/guard/sample/sample.ts",
    "lab/sim/src/judge.ts",
    "model/src/core.ts",
    "vite.config.ts",
  ]) {
    expect(mayBreak("same-canvas", path), path).toBe(false);
  }
});

async function find(folder: string): Promise<Array<string>> {
  return findPrograms({ root, env: process.env }, folder);
}

test("only the programs that hold a package are built for it, and all when that is unclear", async () => {
  expect(await find("core")).toEqual(["wasm"]);
  expect(await find("wasm")).toEqual(["wasm"]);
  expect(await find("schema")).toEqual(["wasm", "schemacheck"]);
  expect(await find("schema-check")).toEqual(["schemacheck"]);
  expect(await find("not-there")).toEqual(Object.keys(programs));
});

test("root runs one job, because it can write to what the copies share", () => {
  expect(chooseJobs(undefined, 8, false)).toBe(4);
  expect(chooseJobs(undefined, 8, true)).toBe(1);
  expect(() => chooseJobs("2", 8, true)).toThrow("as a normal user");
  expect(() => chooseJobs("0", 8, false)).toThrow("whole number");
});

test("only caught breaks give 0, and a break that could not run gives 2", () => {
  expect(exitCode(["caught", "caught"])).toBe(exit.ok);
  expect(exitCode(["caught", "survived"])).toBe(exit.failed);
  expect(exitCode(["caught", "another reason"])).toBe(exit.failed);
  expect(exitCode(["caught", "does not build"])).toBe(exit.failed);
  expect(exitCode(["caught", "too slow"])).toBe(exit.failed);
  expect(exitCode(["survived", "could not run"])).toBe(exit.couldNotRun);
  expect(exitCode([])).toBe(exit.couldNotRun);
});

test("a shared file that a check changes is noticed", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-shared-"));
  const file = join(folder, "deep/tool");

  try {
    await mkdir(join(folder, "deep"));
    await writeFile(file, "one", { mode: 0o644 });

    const base = {
      folder,
      tree: folder,
      browsers: folder,
      shared: [folder],
      stamp: await stampOf([folder]),
    };

    await expect(requireUntouched(base)).resolves.toBeUndefined();
    await chmod(file, 0o600);
    await chmod(file, 0o644);
    await expect(requireUntouched(base)).rejects.toThrow("no result counts");
    await writeFile(file, "two");
    await expect(requireUntouched(base)).rejects.toThrow("no result counts");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("only the packs of Blood's own library may get a new link", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-pack-"));
  const library = "toolchain/blood-1/std-store/k2-std/1";

  const packs = [
    ...[`${library}/backing.pack`, `${library}/proofs/1/intern.pack`],
    ...[`${library}/proofs/1/memo.pack`, `${library}/std.pack`, "node_modules/backing.pack"],
  ];

  const wasChanged = await Promise.all(
    packs.map(async (path) => {
      const file = join(folder, path);

      await mkdir(join(file, ".."), { recursive: true });
      await writeFile(file, "one");

      const before = await stampOf([join(file, "..")]);

      await link(file, join(folder, path.replaceAll("/", "-")));

      return (await stampOf([join(file, "..")])).get(file) !== before.get(file);
    }),
  );

  await rm(folder, { recursive: true, force: true });
  expect(wasChanged).toEqual([false, false, false, true, true]);
});

test("a changed pack of Blood's own library is noticed, also with its old time", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-pack-"));
  const library = "toolchain/blood-1/std-store/k2-std/1";
  const packs = ["backing", "proofs/1/intern", "proofs/1/memo", "std"];

  const results = await Promise.all(
    packs.map(async (name) => {
      const file = join(folder, name, library, `${name}.pack`);

      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, "one");

      await utimes(file, 1, 1);

      const before = await stampOf([join(folder, name)]);

      await writeFile(file, "two");
      await utimes(file, 1, 1);

      const after = await stampOf([join(folder, name)]);

      return `${name}: ${before.get(file) === after.get(file) ? "missed" : "noticed"}`;
    }),
  );

  await rm(folder, { recursive: true, force: true });
  expect(results).toEqual(packs.map((name) => `${name}: noticed`));
});

test("a guard copy has the revision of the site and the changes on disk", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-source-"));
  const source = join(folder, "source");
  const tree = join(folder, "tree");
  const git = (...args: Array<string>) => must("git", args, source);

  try {
    await mkdir(source);
    await git("init", "--quiet");
    await git("config", "user.name", "T");
    await git("config", "user.email", "t@example.com");
    await git("config", "commit.gpgSign", "false");
    await writeFile(join(source, "changed"), "before");
    await writeFile(join(source, "removed"), "gone");
    await git("add", ".");
    await git("commit", "--quiet", "-m", "first");
    await git("checkout", "--quiet", "--detach");
    await git("remote", "add", "origin", "https://example.org/source.git");
    await writeFile(join(source, "changed"), "staged");
    await git("add", "changed");
    await writeFile(join(source, "changed"), "after");
    await writeFile(join(source, "added"), "new");
    await rm(join(source, "removed"));
    vi.stubEnv("GIT_DIR", join(source, ".git"));
    vi.stubEnv("GIT_INDEX_FILE", join(source, ".git/index"));
    await copySources(source, tree);
    vi.unstubAllEnvs();
    expect((await git("remote")).trim()).toBe("origin");
    expect(await git("show", ":changed")).toBe("staged");
    expect(await must("git", ["rev-parse", "HEAD"], tree)).toBe(await git("rev-parse", "HEAD"));
    expect(await must("git", ["remote"], tree)).toBe("");
    expect(await readFile(join(tree, "changed"), "utf8")).toBe("after");
    expect(await readFile(join(tree, "added"), "utf8")).toBe("new");
    expect(existsSync(join(tree, "removed"))).toBe(false);
    await writeFile(join(tree, "changed"), "broken");
    expect(await readFile(join(source, "changed"), "utf8")).toBe("after");
  } finally {
    vi.unstubAllEnvs();
    await rm(folder, { recursive: true, force: true });
  }
});

test("a copy gets none of our own variables, so it cannot check another core", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-variables-"));
  const tree = join(folder, "tree");

  await mkdir(tree);
  vi.stubEnv("SANGUINE_CORE", "/elsewhere/core.wasm");
  vi.stubEnv("GIT_DIR", join(folder, ".git"));
  vi.stubEnv("GIT_INDEX_FILE", join(folder, ".git/index"));

  try {
    const base = { folder, tree, browsers: folder, shared: [], stamp: new Map<string, string>() };
    const names = await withCopy(base, async ({ env }) => Object.keys(env));

    expect(names.filter((name) => name.startsWith("SANGUINE_"))).toEqual([]);
    expect(names).not.toContain("GIT_DIR");
    expect(names).not.toContain("GIT_INDEX_FILE");
    expect(names).toContain("PATH");
  } finally {
    vi.unstubAllEnvs();
    await rm(folder, { recursive: true, force: true });
  }
});

test("a command that ends, but leaves something running until the limit, is not good", async () => {
  const program = `
    const { spawn } = require("node:child_process");
    spawn(process.execPath, ["-e", "setTimeout(() => {}, 30_000)"], { stdio: "inherit" }).unref();
  `;

  const { ok, code, tooSlow } = await run(process.execPath, ["-e", program], {
    cwd: tmpdir(),
    limitMs: 1500,
  });

  expect({ ok, code, tooSlow }).toEqual({ ok: false, code: 0, tooSlow: true });
});

const busyFor = (seconds: number): string => `while (performance.now() < ${seconds * 1000}) {}`;

test("a command that shares its limit gets the rest and names all of it", async () => {
  const { tooSlow, output } = await run(process.execPath, ["-e", busyFor(10)], {
    ...{ cwd: tmpdir(), limitMs: 180_000, spentMs: 179_000 },
  });

  expect({ tooSlow, output }).toEqual({
    tooSlow: true,
    output:
      "it ran longer than its limit of 180 s together with what ran before it and was stopped",
  });
});

test("the programs of a build share one limit, and the message says which one was running", async () => {
  const root = await mkdtemp(join(tmpdir(), "sanguine-builds-"));
  const parts = { one: { output: "one" }, two: { output: "two" } };
  const build: Build = { task: "all", parts, sources: "", output: "dist", stores: [] };

  try {
    await mkdir(join(root, "node_modules/.bin"), { recursive: true });
    await writeFile(join(root, "node_modules/.bin/vp"), "#!/bin/sh\nexec sleep 2\n", {
      mode: 0o755,
    });

    const { tooSlow, output } = await buildCold(
      { root, env: process.env },
      build,
      ["one", "two"],
      3000,
    );

    expect({ tooSlow, output }).toEqual({
      tooSlow: true,
      output:
        "all-two: it ran longer than its limit of 3 s together with what ran before it and was stopped",
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a build that fails without a break says which one and why", async () => {
  const root = await mkdtemp(join(tmpdir(), "sanguine-builds-"));

  try {
    await mkdir(join(root, "node_modules/.bin"), { recursive: true });
    await writeFile(
      join(root, "node_modules/.bin/vp"),
      '#!/bin/sh\ncase "$*" in *guard#build) echo "no room"; exit 1;; esac\n mkdir -p blood/dist\n',
      { mode: 0o755 },
    );

    await expect(buildAll({ root, env: process.env })).rejects.toThrow(
      "the unbroken code does not build: @sanguine.build/guard#build: no room",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a command that never ends is stopped with everything that it started", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-run-"));
  const file = join(folder, "child");

  const program = `
    const { spawn } = require("node:child_process");
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30_000)"]);
    require("node:fs").writeFileSync(${JSON.stringify(file)}, String(child.pid));
    require("node:fs").writeSync(1, "started");
    ${busyFor(20)}
  `;

  try {
    const { ok, tooSlow, output } = await run(process.execPath, ["-e", program], {
      cwd: folder,
      limitMs: 1500,
    });

    expect({ ok, tooSlow, output }).toEqual({
      ...{ ok: false, tooSlow: true },
      output: "it ran longer than its limit of 1.5 s and was stopped\nstarted",
    });
    expect(existsSync(file)).toBe(true);

    const child = Number(await readFile(file, "utf8"));

    await expect
      .poll(() => {
        try {
          return process.kill(child, 0);
        } catch {
          return "gone";
        }
      })
      .toBe("gone");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
