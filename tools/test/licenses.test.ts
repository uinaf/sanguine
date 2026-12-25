import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";

import { findBadLicenses, findUnlisted, readWorkspace } from "../license-policy.ts";

const licenses = join(import.meta.dirname, "../licenses.ts");

const refused = [
  "GPL-3.0-only",
  "AGPL-3.0-or-later",
  "MIT AND GPL-2.0-only",
  "GPL-2.0-only WITH Classpath-exception-2.0",
  "SEE LICENSE IN LICENSE.md",
  "UNLICENSED",
  "Unknown",
  "MPL-2.0",
];

const accepted = ["MIT", "(MIT OR GPL-3.0-only)", "Apache-2.0 WITH LLVM-exception", "MIT AND ISC"];

const shipped = false;

test.each(refused)("refuses %s", (license) => {
  expect(findBadLicenses([{ name: "planted", license, shipped }])).toHaveLength(1);
});

test.each(accepted)("accepts %s", (license) => {
  expect(findBadLicenses([{ name: "planted", license, shipped }])).toHaveLength(0);
});

test("an exception covers only its own packages and license, and nothing that we ship", () => {
  expect(
    findBadLicenses([
      { name: "lightningcss-linux-x64-gnu", license: "MPL-2.0", shipped: false },
      { name: "lightningcss", license: "GPL-3.0-only", shipped: false },
      { name: "lightningcss-unrelated", license: "MPL-2.0", shipped: false },
      { name: "lightningcss-darwin-arm64", license: "MPL-2.0", shipped: true },
    ]).map(({ name }) => name),
  ).toEqual(["lightningcss", "lightningcss-unrelated", "lightningcss-darwin-arm64"]);
});

describe("in a real workspace", () => {
  let root = "";

  type Manifest = {
    name: string;
    version?: string;
    license?: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  async function write(folder: string, manifest: Manifest): Promise<void> {
    await mkdir(join(root, folder), { recursive: true });
    await writeFile(join(root, folder, "package.json"), JSON.stringify(manifest));
  }

  async function check(): Promise<{ code: number | null; output: string }> {
    const install = spawnSync("pnpm", ["install", "--offline", "--no-frozen-lockfile"], {
      cwd: root,
      encoding: "utf8",
    });

    expect(install.status, install.stdout + install.stderr).toBe(0);

    const result = spawnSync(process.execPath, [licenses, root], { encoding: "utf8" });

    return {
      code: result.status,
      output: (result.stdout + result.stderr).replace(/^\d+ (?=dependencies)/u, ""),
    };
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "sanguine-licenses-"));
    await writeFile(join(root, "pnpm-workspace.yaml"), 'packages: ["packages/*"]\n');
    await write("vendor/good", { name: "good", version: "1.0.0", license: "MIT" });
    await write(".", { name: "root", devDependencies: { good: "file:vendor/good" } });
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  test("names a forbidden license that only a workspace package brings in", async () => {
    await write("vendor/bad", { name: "bad", version: "1.0.0", license: "AGPL-3.0-only" });
    await write("packages/example", {
      name: "example",
      devDependencies: { bad: "file:../../vendor/bad" },
    });

    expect(await check()).toMatchObject({
      code: 1,
      output: expect.stringContaining('bad has the license "AGPL-3.0-only"'),
    });
  });

  test("allows an exception for development and refuses it in something we ship", async () => {
    const lightningcss = "file:../../vendor/lightningcss";

    await write("vendor/lightningcss", {
      name: "lightningcss",
      version: "1.0.0",
      license: "MPL-2.0",
    });
    await write("packages/example", { name: "example", devDependencies: { lightningcss } });
    expect(await check()).toMatchObject({ code: 0 });

    await write("packages/example", { name: "example", dependencies: { lightningcss } });
    expect(await check()).toMatchObject({
      code: 1,
      output: expect.stringContaining("for something we ship"),
    });
  });

  test("could not run when pnpm lists nothing", async () => {
    await write(".", { name: "root" });
    expect(await check()).toMatchObject({
      code: 2,
      output: expect.stringContaining("no licenses at all"),
    });
  });
});

test("notices a workspace package that the license list misses", () => {
  const workspace = readWorkspace(
    JSON.stringify([
      { name: "root", devDependencies: { good: { from: "good", version: "1.0.0" } } },
      {
        name: "example",
        dependencies: {
          bad: { from: "bad", version: "1.0.0" },
          root: { from: "root", version: "link:.." },
        },
      },
    ]),
  );

  expect(findUnlisted(workspace, [{ name: "good", license: "MIT", shipped }])).toEqual([
    "bad in example",
  ]);
});
