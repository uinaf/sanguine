import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rm,
  stat,
  truncate,
  utimes,
  writeFile,
} from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { number, object, parse } from "valibot";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { archivesFolder, keptArchive, removeUnused } from "../archives.ts";
import { install } from "../install.ts";
import { type Tool, toolEnvironment, toolFolder } from "../toolchain.ts";

const platform = "linux-x64";
let root = "";
let archives = "";
let archive: Buffer;
let tool: Tool;
let server: Server;
let calls = 0;

async function pack(files: Readonly<Record<string, string>>): Promise<Buffer> {
  const folder = await mkdtemp(join(root, "pack-"));

  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(folder, name), content);
  }

  return execFileSync("tar", ["-czf", "-", "-C", folder, ...Object.keys(files)]);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-archives-"));
  archives = join(root, "cache/sanguine");
  calls = 0;
  archive = await pack({ program: "the program" });
  server = createServer((_, response) => {
    calls += 1;
    response.end(archive);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");

  const { port } = parse(object({ port: number() }), server.address());

  const source = {
    url: `http://127.0.0.1:${port}/`,
    sha256: createHash("sha256").update(archive).digest("hex"),
  };

  tool = {
    ...{ name: "example", version: "1", license: "MIT", strip: 0, members: () => [] },
    archives: { "darwin-arm64": source, "linux-x64": source, "linux-arm64": source },
    programs: [{ path: "program", reports: "1" }],
  };
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  server.closeAllConnections();
  server.close();
  await rm(root, { recursive: true, force: true });
});

const listen = () => vi.spyOn(console, "error").mockImplementation(() => {});

async function installIn(checkout: string, folder: string | undefined = archives) {
  await install(join(root, checkout), tool, platform, folder);

  const target = toolFolder(join(root, checkout), tool, platform);

  return [await readdir(target), await readFile(join(target, "program"), "utf8")];
}

const installed = [["program"], "the program"];

async function keptFile(): Promise<string> {
  const [name = "", ...others] = await readdir(archives);

  expect(others).toEqual([]);

  return join(archives, name);
}

test("a second checkout installs without a download", async () => {
  expect(await installIn("first")).toEqual(installed);
  expect(await installIn("second")).toEqual(installed);
  expect(calls).toBe(1);
});

test.each([
  [
    "with one other byte, which tar does not notice",
    async (path: string) => {
      const bytes = await readFile(path);

      bytes[4] = (bytes[4] ?? 0) ^ 1;
      await writeFile(path, bytes);
      execFileSync("tar", ["-tzf", path]);
    },
  ],
  [
    "with other programs",
    async (path: string) =>
      writeFile(path, await pack({ program: "another program", more: "and one more" })),
  ],
  ["that is cut", async (path: string) => truncate(path, 20)],
  ["that is empty", async (path: string) => truncate(path, 0)],
])("a kept archive %s is replaced and not installed", async (_, change) => {
  const said = listen();

  await installIn("first");

  const path = await keptFile();

  await change(path);
  expect(await installIn("second")).toEqual(installed);
  expect(calls).toBe(2);
  expect(said.mock.calls.map(String)).toEqual([
    expect.stringMatching(
      /^The kept archive of example 1 is removed and downloaded again: .* has the wrong SHA-256.*$/u,
    ),
  ]);
  expect(await readFile(path)).toEqual(archive);
  expect(await installIn("third")).toEqual(installed);
  expect(calls).toBe(2);
});

test("setups at the same moment all work, also when the kept archive is wrong", async () => {
  const installEight = async (round: string) =>
    Promise.all(Array.from({ length: 8 }, async (_, at) => installIn(`${round}-${at}`)));

  const eight = Array.from({ length: 8 }, () => installed);

  listen();
  expect(await installEight("empty")).toEqual(eight);
  await writeFile(await keptFile(), "wrong");
  expect(await installEight("wrong")).toEqual(eight);

  await installIn("again");

  const before = calls;

  expect(await readFile(await keptFile())).toEqual(archive);
  expect(await installIn("last")).toEqual(installed);
  expect(calls).toBe(before);
});

test("a new archive takes the place of the old one, which somebody may still read", async () => {
  const kept = keptArchive(archives, "one");
  const [first, second] = [join(root, "first"), join(root, "second")];

  await writeFile(first, "the first");
  await writeFile(second, "the second");
  await kept.keep(first);

  const reader = await open(await keptFile());

  await kept.keep(second);

  const read = await reader.readFile("utf8");

  await reader.close();
  expect([read, await readFile(await keptFile(), "utf8")]).toEqual(["the first", "the second"]);
});

test("a kept archive stays when tar is missing, and setup says that", async () => {
  const said = listen();

  await installIn("first");
  vi.stubEnv("PATH", root);
  await expect(installIn("second")).rejects.toThrow("spawn tar ENOENT");
  vi.unstubAllEnvs();
  expect(await readFile(await keptFile())).toEqual(archive);
  expect(said).not.toHaveBeenCalled();
  expect(calls).toBe(1);
});

test("something else than a file is never read, and an archive takes its place", async () => {
  await installIn("first");

  const path = await keptFile();

  await rm(path);
  execFileSync("mkfifo", [path]);
  expect(await installIn("second")).toEqual(installed);
  expect(await installIn("third")).toEqual(installed);
  expect(calls).toBe(2);
}, 10_000);

test("without a folder that it can use, setup downloads and says nothing of it", async () => {
  const said = listen();
  const locked = join(root, "locked");

  await writeFile(join(root, "a-file"), "");
  await mkdir(locked);
  await chmod(locked, 0o500);
  expect(await installIn("a", join(root, "a-file/sanguine"))).toEqual(installed);
  expect(await installIn("b", join(root, "a-file"))).toEqual(installed);
  expect(await installIn("c", join(locked, "sanguine"))).toEqual(installed);
  await install(join(root, "d"), tool, platform, undefined);
  await removeUnused(undefined);
  await removeUnused(join(root, "a-file"));
  await removeUnused(join(root, "missing"));
  expect(calls).toBe(4);
  expect(said).not.toHaveBeenCalled();
});

const daysAgo = (days: number): Date => new Date(Date.now() - days * 86_400_000);

test("an archive goes 14 days after its last use, and a temporary file after one", async () => {
  await installIn("first");

  const path = await keptFile();

  const others = {
    "old.tar.gz": 15,
    "young.tar.gz": 13,
    ".new-old": 2,
    ".new-young": 0.9,
    "not-ours": 99,
  };

  for (const [name, days] of Object.entries(others)) {
    await writeFile(join(archives, name), "");
    await utimes(join(archives, name), daysAgo(days), daysAgo(days));
  }

  await utimes(path, daysAgo(15), daysAgo(15));
  await installIn("second");
  expect(Date.now() - (await stat(path)).mtimeMs, "a use renews the time").toBeLessThan(60_000);
  await removeUnused(archives);
  expect((await readdir(archives)).toSorted()).toEqual(
    [".new-young", basename(path), "not-ours", "young.tar.gz"].toSorted(),
  );
  await utimes(path, daysAgo(15), daysAgo(15));
  await removeUnused(archives);
  expect(await readdir(archives)).not.toContain(basename(path));
});

test("the folder is that of the user, and our Blood commands do not move it into a checkout", () => {
  const home = { HOME: "/home/ann" };

  expect(archivesFolder(root, home)).toBe("/home/ann/.cache/sanguine");
  expect(archivesFolder(root, { ...home, XDG_CACHE_HOME: "" })).toBe("/home/ann/.cache/sanguine");
  expect(archivesFolder(root, { ...home, XDG_CACHE_HOME: "here" })).toBe(
    "/home/ann/.cache/sanguine",
  );
  expect(archivesFolder(root, { ...home, XDG_CACHE_HOME: "/cache" })).toBe("/cache/sanguine");
  expect(archivesFolder(root, { ...home, ...toolEnvironment(root) })).toBe(
    "/home/ann/.cache/sanguine",
  );
  expect(archivesFolder(root, {})).toBeUndefined();
});
