import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { number, object, parse } from "valibot";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { install, removeOldVersions } from "../install.ts";
import { type Tool, toolFolder, tools } from "../toolchain.ts";
import { sourceFolder } from "../blood-source.ts";

const platform = "linux-x64";
let root = "";
let archives = "";
let server: Server;
let archive: Buffer;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-install-"));
  archives = join(root, "archives");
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

  await install(root, tool, platform, archives);
  await rm(program);
  await install(root, tool, platform, archives);
  expect(await readFile(program, "utf8")).toBe("the program");
});

test("refuses an archive with the wrong checksum, also when an older one is installed", async () => {
  const right = describeTool(digest());
  const wrong = describeTool("0".repeat(64));

  await install(root, right, platform, archives);

  const end = await install(root, wrong, platform, archives).then(() => "it was installed", String);

  expect(end.replace(wrong.archives[platform].url, "URL").replace(digest(), "ITS OWN")).toBe(
    `Error: URL has the wrong SHA-256. Expected ${"0".repeat(64)}, got ITS OWN`,
  );
  expect(existsSync(toolFolder(root, wrong, platform))).toBe(false);
  expect(await readdir(dirname(toolFolder(root, right, platform)))).toHaveLength(1);
});

test("keeps the other programs when the download of a repair fails", async () => {
  const tool = describeTool(digest());
  const folder = toolFolder(root, tool, platform);

  await install(root, tool, platform, archives);
  await writeFile(join(folder, "other"), "still works");
  await rm(join(folder, "program"));
  await rm(archives, { recursive: true });
  archive = Buffer.from("damaged");
  await expect(install(root, tool, platform, archives)).rejects.toThrow("has the wrong SHA-256");
  expect(await readFile(join(folder, "other"), "utf8")).toBe("still works");
});

const hoursAgo = (hours: number): Date => new Date(Date.now() - hours * 3_600_000);

test("setup removes old versions and what a killed setup left, but nothing of one that runs", async () => {
  const wanted = [sourceFolder(root), toolFolder(root, tools.blood)];
  const folder = dirname(sourceFolder(root));

  for (const path of [
    ...wanted,
    ...[".new-old", ".new-young", "blood-old"].map((name) => join(folder, name)),
  ]) {
    await mkdir(join(path, "unpacked"), { recursive: true });
  }

  for (const path of wanted) {
    await utimes(path, hoursAgo(25), hoursAgo(25));
  }

  await utimes(join(folder, ".new-old"), hoursAgo(25), hoursAgo(25));
  await utimes(join(folder, ".new-young"), hoursAgo(23), hoursAgo(23));
  await removeOldVersions(root, platform);
  expect((await readdir(folder)).toSorted()).toEqual(
    [".new-young", ...wanted.map((path) => basename(path))].toSorted(),
  );
});
