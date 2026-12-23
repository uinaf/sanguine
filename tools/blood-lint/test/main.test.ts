import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { object, parse, string } from "valibot";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";

const main = join(import.meta.dirname, "../src/main.ts");
const printed = object({ stdout: string(), stderr: string() });
const run = promisify(execFile);
let folder = "";

type Result = { code: number; output: string };

async function lint(...args: Array<string>): Promise<Result> {
  const child = run("node", [main, ...args], { cwd: folder });
  const { stdout, stderr } = await child.catch((error: unknown) => parse(printed, error));

  return { code: child.child.exitCode ?? -1, output: stdout + stderr };
}

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "blood-lint-"));

  const files = {
    "clean/a.blood": "namespace a\nfn f() -> u64 { 1 }\n",
    "clean/.blood/cache.blood": "not Blood at all",
    "wrong/a.blood": "namespace a\nfn f(mut v: Vec<u64>) { g(v, h(mut v)) }\n",
    "broken/a.blood": "namespace a\nfn f(mut v: Vec<u64>) { g(v, h(mut v)) }\n",
    "broken/b.blood": "namespace a\nfn f( {\n",
    "core/package.blood": 'Package { name: "core", caps: [] }\n',
    "core/a.blood": "namespace a\nfn f(x: f64) { }\n",
    "edge/package.blood": 'Package { name: "edge", ffi: Ffi { symbols: ["f"] } }\n',
    "edge/a.blood": "namespace a\nfn f(x: f64) { }\n",
    "edge/inner/package.blood": 'Package { name: "inner", caps: [] }\n',
    "edge/inner/deep/b.blood": "namespace b\nfn f(x: f64) { }\n",
    "edge-two/package.blood": 'Package { name: "two", caps: [], ffi: Ffi { symbols: ["f"] } }\n',
    "edge-two/a.blood": "namespace a\nfn f(x: f64) { }\n",
    "core/workspace.blood": 'Workspace { members: ["core"] }\n',
    "empty/readme.txt": "",
    "linked/a.blood": "namespace a\n",
  };

  for (const [name, text] of Object.entries(files)) {
    const file = join(folder, name);

    await mkdir(join(file, ".."), { recursive: true });
    await writeFile(file, text);
  }
});

afterAll(() => rm(folder, { recursive: true, force: true }));

test("exits with 0 when all files are clean, and skips Blood's own cache", async () => {
  expect(await lint("clean")).toEqual({
    code: 0,
    output: "Unsafe patterns: 0. Blood files checked: 1\n",
  });
});

test("exits with 1 when it finds a pattern", async () => {
  const { code, output } = await lint("wrong");

  expect(code).toBe(1);
  expect(output).toContain("wrong/a.blood:2:25: nested-alias: This call names `v` twice");
});

test("exits with 2 when it cannot read a file, also beside real findings", async () => {
  const { code, output } = await lint("broken");

  expect(code).toBe(2);
  expect(output).toContain("nested-alias");
  expect(output).toMatch(/broken\/b\.blood:\d+:\d+: could not read this file/u);
  expect(output).toContain("could not run: 1 of 2 files were not checked");
});

test("keeps every package pure, except the ones named with --host", async () => {
  const { code, output } = await lint("edge");

  expect(code).toBe(1);
  expect(output).toContain("edge/a.blood:2:9: core-pure: `f64` is a float or holds one.");
});

test("--host stops at the border of the package that it names", async () => {
  const { code, output } = await lint("--host", "edge", "edge", "edge-two");

  expect(code).toBe(1);
  expect(output).not.toContain("edge/a.blood");
  expect(output).toContain("edge/inner/deep/b.blood:2:9: core-pure:");
  expect(output).toContain("edge-two/a.blood:2:9: core-pure:");
  expect(output).toContain("Unsafe patterns: 2.");
});

test("does not follow links", async () => {
  await symlink(join(folder, "clean"), join(folder, "linked/there"));

  const { code, output } = await lint("linked");

  expect(code).toBe(2);
  expect(output).toContain("is a link, and the lint does not follow links");
});

test.each([
  [["missing"], "missing does not exist"],
  [["empty"], "there is no Blood file in empty"],
  [["--host", "clean", "clean"], "the host package clean has no package.blood"],
  [["--host", "edge/inner/deep", "edge"], "the host package edge/inner/deep has no package.blood"],
  [["--host", "core", "core"], "core/package.blood has no `ffi`, so it is a part of the core"],
  [[], "name the folders to check"],
])("exits with 2 for %j", async (args, reason) => {
  const { code, output } = await lint(...args);

  expect(code).toBe(2);
  expect(output).toContain("could not run:");
  expect(output).toContain(reason);
});
