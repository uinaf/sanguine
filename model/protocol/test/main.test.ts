import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, test } from "vite-plus/test";

const main = join(import.meta.dirname, "../main.ts");

test.for([
  [["--only", "room: one crash"], 0, "1633 states", ""],
  [["--only", "lease: a removal", "--list"], 0, "lease: a removal with a relay", ""],
  [["--only", "no such case"], 2, "", "no case has this name"],
  [["--unknown"], 2, "", "--unknown"],
  [["--part", "3/2"], 2, "", "--part is 1/2 or 2/2"],
] as const)("the command %s ends with %i", ([args, code, out, err]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [main, ...args], {
    encoding: "utf8",
  });

  expect(status).toBe(code);
  expect(stdout).toContain(out);
  expect(stderr).toContain(err);
});

const list = (...args: ReadonlyArray<string>): Array<string> =>
  spawnSync(process.execPath, [main, "--wide", "--list", ...args], { encoding: "utf8" })
    .stdout.trim()
    .split("\n");

test("the two parts have every case once", () => {
  const parts = [list("--part", "1/2"), list("--part", "2/2")];

  expect(parts.flat().toSorted()).toEqual(list().toSorted());
  expect(parts.every((part) => part.length > 1)).toBe(true);
});

test("the program runs the cases of every folder", () => {
  const listed = new Set(list().flatMap((line) => line.split(": ").slice(0, -1)));
  const folders = globSync("*/stories.ts", { cwd: dirname(main) }).map((path) => dirname(path));

  expect([...listed].toSorted()).toEqual(folders.toSorted());
});
