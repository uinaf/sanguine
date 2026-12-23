import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { number, object, parse } from "valibot";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { install } from "../install.ts";
import { type Tool, toolFolder } from "../toolchain.ts";

const platform = "linux-x64";
let root = "";
let server: Server;
let archive: Buffer;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-install-"));
  await mkdir(join(root, "source"));
  await writeFile(join(root, "source/program"), "the program");
  execFileSync("tar", [
    "-czf",
    join(root, "archive.tar.gz"),
    "-C",
    join(root, "source"),
    "program",
  ]);
  archive = await readFile(join(root, "archive.tar.gz"));
  server = createServer((_, response) => response.end(archive)).listen(0, "127.0.0.1");
  await once(server, "listening");
});

afterEach(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

function describeTool(sha256: string): Tool {
  const { port } = parse(object({ port: number() }), server.address());
  const source = { url: `http://127.0.0.1:${port}/`, sha256 };

  return {
    name: "example",
    version: "1",
    license: "MIT",
    archives: { "darwin-arm64": source, "linux-x64": source, "linux-arm64": source },
    strip: 0,
    members: () => [],
    programs: [{ path: "program", reports: "1" }],
  };
}

function digest(): string {
  return createHash("sha256").update(archive).digest("hex");
}

test("puts a deleted program back", async () => {
  const tool = describeTool(digest());
  const program = join(toolFolder(root, tool, platform), "program");

  await install(root, tool, platform);
  await rm(program);
  await install(root, tool, platform);
  expect(await readFile(program, "utf8")).toBe("the program");
});

test("refuses an archive with the wrong checksum, also when an older one is installed", async () => {
  const right = describeTool(digest());
  const wrong = describeTool("0".repeat(64));

  await install(root, right, platform);
  await expect(install(root, wrong, platform)).rejects.toThrow(
    `has the wrong SHA-256. Expected ${"0".repeat(64)}, got ${digest()}`,
  );
  expect(existsSync(toolFolder(root, wrong, platform))).toBe(false);
  expect(await readdir(dirname(toolFolder(root, right, platform)))).toHaveLength(1);
});

test("keeps the other programs when the download of a repair fails", async () => {
  const tool = describeTool(digest());
  const folder = toolFolder(root, tool, platform);

  await install(root, tool, platform);
  await writeFile(join(folder, "other"), "still works");
  await rm(join(folder, "program"));
  archive = Buffer.from("damaged");
  await expect(install(root, tool, platform)).rejects.toThrow("has the wrong SHA-256");
  expect(await readFile(join(folder, "other"), "utf8")).toBe("still works");
});

test("says why Chromium could not be installed", async () => {
  await mkdir(join(root, "node_modules/playwright"), { recursive: true });
  await writeFile(
    join(root, "node_modules/playwright/cli.js"),
    'console.log("no space left on the disk"); process.exit(1);',
  );

  const module = pathToFileURL(join(import.meta.dirname, "../install.ts")).href;

  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `import { installBrowser } from ${JSON.stringify(module)}; installBrowser(${JSON.stringify(root)});`,
    ],
    { encoding: "utf8" },
  );

  expect(status).toBe(1);
  expect(stdout).toContain("no space left on the disk");
  expect(stderr).toContain("could not install Chromium");
});
