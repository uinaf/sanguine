import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { exit } from "../../../tools/exit.ts";
import { parseBreak, readFolder, type Reading } from "../break.ts";
import { checkNames, describePromises, readContract } from "../list.ts";
import { promises } from "../promises.ts";
import { run } from "../run.ts";
import { exitCode, judge } from "../verdict.ts";

const contract = await readContract(join(import.meta.dirname, "../../.."));

const lines = {
  Break: "A repeated edit is stored again",
  Promise: "no-edit-twice",
  Rule: "E3, rules 1, SPEC 4, #39",
  Test: "packages/room/test/room.test.ts > a repeat > gets its first answer",
  Message: "expected 2 to be 1",
};

function read(changes: Partial<Record<string, string>> = {}): Reading {
  const head = Object.entries({ ...lines, ...changes })
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");

  return checkNames(
    parseBreak("breaks/twice.patch", `${head}\n\n--- a/room.ts\n+++ b/room.ts\nWrong: line\n`),
    contract,
  );
}

test("reads what a break says about itself", () => {
  expect(read()).toMatchObject({
    tag: "read",
    planted: {
      name: "twice",
      promise: "no-edit-twice",
      rules: ["E3", "rules 1", "SPEC 4", "#39"],
      message: "expected 2 to be 1",
      expect: undefined,
    },
  });
});

test.each([
  ["no message", { Message: undefined }, "each once"],
  ["a message that fits any failure", { Message: "to be 1" }, "too short"],
  ["a test without a file", { Test: "gets its first answer" }, "must look like"],
  ["an unknown line", { Reason: "none" }, "each once"],
  ["an unknown promise", { Promise: "all-is-well" }, 'no promise "all-is-well"'],
  ["an unknown rule", { Rule: "E3, E99" }, 'no rule "E99"'],
  ["an unknown section", { Rule: "SPEC 99" }, 'no rule "SPEC 99"'],
])("does not read a break with %s", (_, changes, why) => {
  expect(read(changes)).toMatchObject({ tag: "unreadable", why: expect.stringContaining(why) });
});

test("only the expected message is a catch", () => {
  const message = "expected 2 to be 1";

  expect(judge({ tag: "failed", message: `AssertionError: ${message}` }, message).tag).toBe(
    "caught",
  );
  expect(judge({ tag: "failed", message: "Test timed out in 5000ms" }, message).tag).toBe(
    "another message",
  );
  expect(judge({ tag: "passed" }, message).tag).toBe("survived");
  expect(judge({ tag: "too slow", why: "" }, message).tag).toBe("too slow");
  expect(judge({ tag: "could not run", why: "" }, message).tag).toBe("could not run");
});

test("only caught breaks give 0, and a break that could not run gives 2", () => {
  expect(exitCode(["caught", "caught"])).toBe(exit.ok);
  expect(exitCode(["caught", "survived"])).toBe(exit.failed);
  expect(exitCode(["caught", "another message"])).toBe(exit.failed);
  expect(exitCode(["caught", "does not build"])).toBe(exit.failed);
  expect(exitCode(["caught", "too slow"])).toBe(exit.failed);
  expect(exitCode(["survived", "could not run"])).toBe(exit.couldNotRun);
  expect(exitCode([])).toBe(exit.couldNotRun);
});

test("a command that never ends is stopped with everything that it started", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-run-"));
  const file = join(folder, "child");

  const program = `
    const { spawn } = require("node:child_process");
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30_000)"]);
    require("node:fs").writeFileSync(${JSON.stringify(file)}, String(child.pid));
    while (true) {}
  `;

  try {
    const { ok, tooSlow } = await run(process.execPath, ["-e", program], {
      cwd: folder,
      limitMs: 2000,
    });

    expect({ ok, tooSlow }).toEqual({ ok: false, tooSlow: true });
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
}, 20_000);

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

test("a promise without a written break is listed as not built", () => {
  expect(describePromises([], contract)).toContain("NOT BUILT  Confirm before storing · R2 · #21");
});

test("the controls are listed as the proof of the guard", async () => {
  const readings = await readFolder(join(import.meta.dirname, "../controls"));
  const controls = readings.flatMap((each) => (each.tag === "read" ? [each.planted] : []));
  const list = describePromises(controls, contract);

  expect(controls).toHaveLength(readings.length);
  expect(list).toContain("(nothing-catches-it): survived");
  expect(list.slice(list.indexOf("(the-guard-works)"))).not.toContain("NOT BUILT");
});
