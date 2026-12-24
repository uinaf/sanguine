import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { object, parse, string } from "valibot";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";

import { run as check } from "../src/run.ts";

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

const wrongFile = "namespace a\nfn f(mut v: Vec<u64>) { g(v, h(mut v)) }\n";

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "blood-lint-"));

  const files = {
    "clean/a.blood": "namespace a\nfn f() -> u64 { 1 }\n",
    "clean/.blood/cache.blood": "not Blood at all",
    "wrong/a.blood": wrongFile,
    "broken/a.blood": wrongFile,
    "broken/b.blood": "namespace a\nfn f( {\n",
    "core/package.blood": 'Package { name: "core", caps: [] }\n',
    "core/a.blood": "namespace a\nfn f(x: f64) { }\n",
    "edge/package.blood": 'Package { name: "edge", ffi: Ffi { symbols: ["f"] } }\n',
    "edge/a.blood": "namespace a\nfn f(x: f64) { }\n",
    "edge/inner/package.blood": 'Package { name: "inner", caps: [] }\n',
    "edge/inner/deep/b.blood": "namespace b\nfn f(x: f64) { }\n",
    "edge-two/package.blood": 'Package { name: "two", caps: [], ffi: Ffi { symbols: ["f"] } }\n',
    "edge-two/a.blood": "namespace a\nfn f(x: f64) { }\n",
    "empty-ffi/package.blood": 'Package { name: "e", caps: [], ffi: Ffi { symbols: [] } }\n',
    "empty-ffi/a.blood": "namespace a\nfn f() -> u64 { median_sorted([]).to_u64() }\n",
    "all/workspace.blood": 'Workspace { members: ["dist/made", "node_modules/*", "deep/**"] }\n',
    "all/dist/made/package.blood": 'Package { name: "made", caps: [] }\n',
    "all/dist/made/dist/a.blood": wrongFile,
    "all/dist/other.blood": wrongFile,
    "all/node_modules/one/package.blood": 'Package { name: "one", caps: [] }\n',
    "all/node_modules/one/a.blood": wrongFile,
    "all/deep/er/dist/package.blood": 'Package { name: "deep", caps: [] }\n',
    "all/deep/er/dist/a.blood": wrongFile,
    "gone/workspace.blood": 'Workspace { members: ["there"] }\n',
    "no-manifest/workspace.blood": 'Workspace { members: ["there"] }\n',
    "no-manifest/there/a.blood": "namespace a\n",
    "dotted/workspace.blood": 'Workspace { members: [".there"] }\n',
    "dotted/.there/package.blood": 'Package { name: "there", caps: [] }\n',
    "dotted/.there/a.blood": wrongFile,
    "no-members/workspace.blood": "Workspace { }\n",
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

const checkIn = (paths: Array<string>, hosts: Array<string>): ReturnType<typeof check> =>
  check(
    paths.map((path) => join(folder, path)),
    hosts.map((host) => join(folder, host)),
  );

test("keeps every package pure that is not in the list of host packages", async () => {
  const { code, output } = await lint("edge");

  expect(code).toBe(1);
  expect(output).toContain("edge/a.blood:2:9: core-pure: `f64` is a float or holds one.");
});

test("the name of a host package covers that package only", async () => {
  const { findings } = await checkIn(["edge", "edge-two"], ["edge"]);
  const found = findings.map(({ path, rule }) => `${path.slice(path.indexOf("edge"))} ${rule}`);

  expect(found).toEqual(
    ["edge/inner/deep/b.blood core-pure", "edge-two/a.blood core-pure"].toSorted(),
  );
});

test.each([
  ["core", "gives no symbol to a host with `ffi`"],
  ["empty-ffi", "gives no symbol to a host with `ffi`"],
  ["clean", "has no package.blood"],
  ["edge/inner/deep", "has no package.blood"],
  ["missing", "has no package.blood"],
])("%s cannot be a host package", async (host, reason) => {
  await expect(checkIn(["core", "empty-ffi", "clean", "edge"], [host])).rejects.toThrow(reason);
});

test("checks every member of the workspace, whatever its folder is called", async () => {
  const { code, output } = await lint("all");

  expect(code).toBe(1);

  for (const file of ["dist/made/dist", "node_modules/one", "deep/er/dist"]) {
    expect(output).toContain(`all/${file}/a.blood:2:25: nested-alias`);
  }

  expect(output).toContain("Unsafe patterns: 9. Blood files checked: 7");
});

test("checks a member with a hidden name too", async () => {
  expect((await lint("dotted")).output).toContain("dotted/.there/a.blood:2:25: nested-alias");
});

test("does not accept a member behind a link", async () => {
  await mkdir(join(folder, "joined"));
  await writeFile(join(folder, "joined/workspace.blood"), 'Workspace { members: ["on/made"] }\n');
  await symlink(join(folder, "all/dist"), join(folder, "joined/on"));

  const { code, output } = await lint("joined");

  expect(code).toBe(2);
  expect(output).toContain("the lint does not follow links");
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
  [["gone"], "gone/there does not exist"],
  [["no-manifest"], "names no-manifest/there, which has no package.blood"],
  [["no-members"], "cannot read `members` in"],
  [["--host", "edge", "edge"], "Unknown option '--host'"],
  [[], "name the folders to check"],
])("exits with 2 for %j", async (args, reason) => {
  const { code, output } = await lint(...args);

  expect(code).toBe(2);
  expect(output).toContain("could not run:");
  expect(output).toContain(reason);
});
