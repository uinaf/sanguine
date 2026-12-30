import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { expect, test } from "vite-plus/test";

import manifest from "../../../package.json" with { type: "json" };
import { CouldNotRun, exit } from "../../../tools/exit.ts";
import { type Reading, readFolder } from "../break.ts";
import { choosePart } from "../jobs.ts";
import { run } from "../run.ts";

const guard = join(import.meta.dirname, "..");
const breaks = join(guard, "breaks");
const controls = join(guard, "controls");
const readings = [...(await readFolder(breaks)), ...(await readFolder(controls))];
const workflow = await readFile(join(guard, "../../.github/workflows/after-merge.yml"), "utf8");
const scripts: Readonly<Record<string, string>> = manifest.scripts;

test("CI plants each break once and every control in each job", async () => {
  const jobs = /^ {8}part: \[tools, (.+)\]$/mu.exec(workflow)?.[1]?.split(", ") ?? [];
  const planted: Array<string> = [];
  const expected = (await readdir(controls)).toSorted();

  expect(jobs).toHaveLength(3);
  expect(expected.length).toBeGreaterThan(0);

  for (const job of jobs) {
    const command = scripts[`verify:${job}`] ?? "";
    const part = /^pnpm guard --jobs 3 --part (\S+)$/u.exec(command)?.[1] ?? "";
    const checked: Array<string> = [];

    expect(part, command).toMatch(/^[123]\/3$/u);

    for (const each of choosePart(readings, part)) {
      if (each.tag === "unreadable") {
        throw new Error(each.why);
      }

      const files = each.planted.expect === undefined ? planted : checked;

      files.push(basename(each.planted.file));
    }

    expect(checked, job).toEqual(expected);
  }

  expect(planted.toSorted()).toEqual((await readdir(breaks)).toSorted());
});

test("a bad break stops every part from passing", () => {
  const bad: Reading = { tag: "unreadable", name: "missing", why: "no break proves this promise" };

  for (const part of ["1/3", "2/3", "3/3"]) {
    expect(choosePart([...readings, bad], part)).toContain(bad);
  }
});

test("the guard refuses an impossible or empty part", () => {
  for (const part of ["", "0/1", "1/0", "3/2", "1.5/2", "1/2/3", "1/", "1/99999999999999999"]) {
    expect(() => choosePart(readings, part), part).toThrow(CouldNotRun);
  }

  expect(() => choosePart(readings.slice(0, 2), "3/3")).toThrow(CouldNotRun);
});

async function refused(args: Array<string>, reason: string) {
  const command = ["main.ts", "--part", ...args, "--jobs", "0"];
  const result = await run(process.execPath, command, { cwd: guard, limitMs: 10_000 });

  expect(result.code, result.output).toBe(exit.couldNotRun);
  expect(result.output).toContain(reason);
}

test("the command checks the part before starting any jobs", async () => {
  await refused(["4/3"], "--part needs");
  await refused(["1/3", "--list"], "give --part once");
  await refused(["1/3", "--page"], "give --part once");
  await refused(["1/3", "--part", "2/3"], "give --part once");
  await refused(["1/3", "breaks/missing.patch"], "give --part once");
});
