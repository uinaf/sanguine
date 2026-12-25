import { existsSync } from "node:fs";
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { expect, test, vi } from "vite-plus/test";

import { programs } from "../../../blood/vite.config.ts";
import { exit } from "../../../tools/exit.ts";
import { parseBreak, readFolder, type Reading } from "../break.ts";
import { fingerprint, requireUntouched, stampOf, withCopy } from "../copy.ts";
import {
  checkNames,
  describePromises,
  findBare,
  findBuilt,
  findTwins,
  readContract,
  takePart,
} from "../list.ts";
import { chooseJobs } from "../jobs.ts";
import { onePath } from "../one-path.ts";
import { type Build, buildAll, buildCold } from "../plant.ts";
import { mayBreak, promises } from "../promises.ts";
import { findPrograms } from "../programs.ts";
import { run } from "../run.ts";
import { makeStep, orderOfAll, type Step } from "../order.ts";
import { onlyDifferent } from "../values.ts";
import { exitCode, judge } from "../verdict.ts";

const contract = await readContract(join(import.meta.dirname, "../../.."));

const lines = {
  Break: "A repeated edit is stored again",
  Promise: "no-edit-twice",
  Rule: "E3, rules 1, SPEC 4, #39",
  Test: "packages/room/test/room.test.ts > a repeat > gets its first answer",
  Expected: "1 entry",
  Got: "2 entries",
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
      values: { expected: "1 entry", got: "2 entries" },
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
  ["no value", { Got: undefined }, "each once"],
  ["true and false", { Expected: "true", Got: "false" }, "do not show what went wrong"],
  [
    "true and false of one assertion",
    { Expected: "assertion 1, true", Got: "false" },
    "do not show",
  ],
  ["the same value twice", { Got: "1 entry" }, "look the same"],
  ["the same value of one assertion", { Expected: "assertion 1, 5", Got: "5" }, "look the same"],
  ["a shortened value", { Got: "{ Object (answers) }" }, "left out a part"],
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
const ownCheck = "lab/guard/sample/own-check.ts";

test.each([
  ["a dot", "./lab/guard/sample/own-check.ts"],
  ["a detour", "lab/guard/test/../sample/own-check.ts"],
  ["a detour through a folder that is not there", "lab/none/../guard/sample/own-check.ts"],
  ["two slashes", "lab//guard/sample//own-check.ts"],
  ["the whole path", join(root, ownCheck)],
])("a script and a test have one path, also when written with %s", (_, path) => {
  expect(read({ Test: undefined, Script: path })).toMatchObject({
    planted: { check: { file: ownCheck } },
  });
  expect(read({ Test: `${path.replace("own-check", "x.test")} > x` })).toMatchObject({
    planted: { check: { file: "lab/guard/sample/x.test.ts" } },
  });
});

test("a link and another case give the path of the real file", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-links-"));

  try {
    await symlink(join(root, "lab/guard"), join(folder, "guard"));
    expect(onePath(relative(root, join(folder, "guard/sample/own-check.ts")))).toBe(ownCheck);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }

  const shouted = "lab/guard/sample/OWN-CHECK.ts";

  expect(onePath(shouted)).toBe(existsSync(join(root, shouted)) ? ownCheck : shouted);
});

test("a check outside the repository is refused", () => {
  expect(read({ Test: undefined, Script: "../elsewhere/check.ts" })).toMatchObject({
    tag: "unreadable",
    why: expect.stringContaining("a file of this repository"),
  });
});

test("only a control may say what it expects, and it proves no promise", () => {
  const control = { Expect: "survived", Promise: "the-sample-works" };

  expect(read(control, "controls").tag).toBe("read");
  expect(read({ Promise: "the-sample-works" }, "controls").tag).toBe("unreadable");
  expect(read({ Expect: "survived" }, "controls").tag).toBe("unreadable");
});

test("a written break is no longer planned, and its name ends with .patch", async () => {
  const folder = join(await mkdtemp(join(tmpdir(), "sanguine-breaks-")), "breaks");

  try {
    await mkdir(folder);
    await writeFile(join(folder, "twice.patch"), write());
    expect(findBuilt(await readFolder(folder), ["another"])).toEqual([]);
    expect(findBuilt(await readFolder(folder), ["another", "twice"])).toMatchObject([
      { name: "twice", why: expect.stringContaining('still has it under "planned"') },
    ]);

    await writeFile(join(folder, "again.pach"), write());
    expect(await readFolder(folder)).toMatchObject([
      { tag: "unreadable", why: expect.stringContaining("must end with .patch") },
      { tag: "read" },
    ]);
  } finally {
    await rm(join(folder, ".."), { recursive: true, force: true });
  }
});

test("a promise has a break, or says that it is planned, and never both", () => {
  const planted = [read()].flatMap((each) => (each.tag === "read" ? [each.planted] : []));

  const names = findBare(planted, [
    { id: "no-edit-twice" },
    { id: "same-canvas", isPlanned: true },
    { id: "saved-stays-saved" },
  ]).map((each) => (each.tag === "read" ? "" : `${each.name}: ${each.why}`));

  expect(names).toEqual([
    "saved-stays-saved: no break proves this promise. Write one, or say isPlanned in promises.ts",
  ]);
  expect(findBare(planted, [{ id: "no-edit-twice", isPlanned: true }])).toMatchObject([
    { name: "no-edit-twice", why: expect.stringContaining("still says isPlanned") },
  ]);
});

test("two breaks that fail in the same way are refused", () => {
  const first = read();
  const second = checkNames(parseBreak("breaks/again.patch", write()), contract);
  const third = checkNames(parseBreak("breaks/third.patch", write({ Got: "3 entries" })), contract);

  expect(findTwins([first, second, third])).toMatchObject([
    { name: "again", why: expect.stringContaining("fails exactly like twice") },
  ]);
});

test("the parts together hold every break exactly once", () => {
  for (const size of [1, 2, 7, 30, 68]) {
    const all = Array.from({ length: size }, (_, index) => index);

    for (const parts of [1, 2, 3, 5, 6]) {
      const taken = Array.from({ length: parts }, (_, part) => takePart(all, part, parts));

      expect(taken.flat().toSorted((left, right) => left - right)).toEqual(all);
    }
  }
});

function renameRunner({ made, inWait }: Step): Step {
  const renamed = new Error(made.message);

  renamed.stack = (made.stack ?? "").replaceAll("/chunks/run.", "/chunks/tests.");

  return { made: renamed, inWait };
}

test("no stack is proof when Vitest renames the module that calls the tests", async () => {
  const call = makeStep(false);

  await new Promise(setImmediate);

  const step = makeStep(false);

  expect(orderOfAll(call, [step])).toBe("in turn");
  expect(orderOfAll(call, [renameRunner(step)])).toBe("unknown");
  expect(orderOfAll(renameRunner(call), [step])).toBe("unknown runner");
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

test("only the recorded values are a catch", () => {
  const values = { expected: "1", got: "2" };

  expect(judge({ tag: "refuted", from: "", values }, values).tag).toBe("caught");
  expect(
    judge({ tag: "refuted", from: "", values: { expected: "1", got: "22" } }, values).tag,
  ).toBe("other values");
  expect(judge({ tag: "broke", why: "expected 1, got 2" }, values).tag).toBe("another reason");
  expect(judge({ tag: "passed" }, values).tag).toBe("survived");
  expect(judge({ tag: "too slow", why: "" }, values).tag).toBe("too slow");
});

test("only the lines that differ are compared, and a long value keeps its fingerprint", () => {
  expect(onlyDifferent("a\n  b: 1,\nc", "a\n  b: 2,\nc")).toEqual({
    expected: "b: 1,",
    got: "b: 2,",
  });
  expect(onlyDifferent("a\nb", "a\nx\nb")).toEqual({ expected: "(nothing)", got: "x" });
  expect(onlyDifferent("a", " a")).toEqual({ expected: '"a"', got: '" a"' });

  const [first, second] = ["x", "y"].map((end) => onlyDifferent("1", "2".repeat(500) + end).got);

  expect(first).toMatch(/^2{200} … sha256:[0-9a-f]{16}$/u);
  expect(first).not.toBe(second);
});

test.each([
  ["a\n\n", "x\ny"],
  ["  a  ", "b\t"],
  ["", " "],
  ["one", "one "],
])("the values of %j and %j can be copied into a break", (expected, got) => {
  const values = onlyDifferent(expected, got);

  expect(read({ Expected: values.expected, Got: values.got })).toMatchObject({
    tag: "read",
    planted: { values },
  });
});

function printRows(first: number, second: number): string {
  return `{\n  "rows": [\n    {\n      "got": ${first},\n    },\n    {\n      "got": ${second},\n    },\n  ],\n}`;
}

test("the place of a difference tells two rows apart", () => {
  expect(onlyDifferent(printRows(6, 6), printRows(5, 6)).expected).toBe('rows[0]: "got": 6,');
  expect(onlyDifferent(printRows(6, 6), printRows(6, 5)).expected).toBe('rows[1]: "got": 6,');
  expect(onlyDifferent("[\n  1,\n  2,\n]", "[\n  1,\n  3,\n]").expected).toBe("[1]: 2,");
  expect(onlyDifferent("one\n  two", "one\n  three").expected).toBe("two");
});

test("a break may change only code that we ship, or the code that its own promise names", () => {
  expect(mayBreak("same-canvas", "packages/client/src/client.ts")).toBe(true);
  expect(mayBreak("same-canvas", "blood/core/view.blood")).toBe(true);
  expect(mayBreak("licenses-fit", "tools/license-policy.ts")).toBe(true);
  expect(mayBreak("no-unsafe-blood", "tools/blood-lint/src/rules/lost-change.ts")).toBe(true);

  for (const path of [
    "tools/license-policy.ts",
    "tools/exit.ts",
    "packages/client/test/client.test.ts",
    "packages/client/package.json",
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
  expect(exitCode(["caught", "other values"])).toBe(exit.failed);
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

test("a copy gets none of our own variables, so it cannot check another core", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-variables-"));
  const tree = join(folder, "tree");

  await mkdir(tree);
  vi.stubEnv("SANGUINE_CORE", "/elsewhere/core.wasm");

  try {
    const base = { folder, tree, browsers: folder, shared: [], stamp: new Map<string, string>() };
    const names = await withCopy(base, async ({ env }) => Object.keys(env));

    expect(names.filter((name) => name.startsWith("SANGUINE_"))).toEqual([]);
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

test("every promise has one id, and every planned break has one name and a real rule", () => {
  const ids = promises.map(({ id }) => id);
  const planned = promises.flatMap((each) => each.planned);
  const names = planned.map(({ name }) => name);

  expect(ids).toEqual([...new Set(ids)]);
  expect(names).toEqual([...new Set(names)]);

  for (const { rule } of planned) {
    expect(read({ Rule: rule }).tag, rule).toBe("read");
  }
});

test("a promise without a written break is listed as not built, whatever the controls prove", async () => {
  const readings = await readFolder(join(import.meta.dirname, "../controls"));
  const controls = readings.flatMap((each) => (each.tag === "read" ? [each.planted] : []));
  const list = describePromises(controls, contract);

  expect(controls).toHaveLength(readings.length);

  for (const { what, rule, issue } of promises.flatMap(({ planned }) => planned)) {
    expect(list).toContain(`NOT BUILT  ${what} · ${rule} · #${issue}`);
  }

  expect(list).not.toContain("nothing-catches-it");
});
