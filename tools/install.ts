import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

import { CouldNotRun } from "./exit.ts";
import { type Platform, type Tool, toolFolder, tools } from "./toolchain.ts";

const run = promisify(execFile);
const downloadAttempts = 3;
const downloadTimeoutMs = 300_000;

async function download(url: string, file: string): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(downloadTimeoutMs) });

      if (!response.ok || response.body === null) {
        throw new Error(`the server answered ${response.status}`);
      }

      const hash = createHash("sha256");

      await pipeline(
        response.body,
        async function* (chunks: AsyncIterable<Uint8Array>) {
          for await (const chunk of chunks) {
            hash.update(chunk);
            yield chunk;
          }
        },
        createWriteStream(file),
      );

      return hash.digest("hex");
    } catch (error) {
      if (attempt === downloadAttempts) {
        throw new CouldNotRun(`could not download ${url}`, { cause: error });
      }
    }
  }
}

function isComplete(folder: string, tool: Tool): boolean {
  return tool.programs.every(({ path }) => existsSync(join(folder, path)));
}

export async function install(root: string, tool: Tool, platform: Platform): Promise<void> {
  const target = toolFolder(root, tool, platform);

  if (isComplete(target, tool)) {
    return;
  }

  const archive = tool.archives[platform];

  await mkdir(dirname(target), { recursive: true });

  const scratch = await mkdtemp(join(dirname(target), ".new-"));

  try {
    console.log(`Downloading ${tool.name} ${tool.version}`);

    const file = join(scratch, "archive.tar.gz");
    const unpacked = join(scratch, "unpacked");
    const digest = await download(archive.url, file);

    if (digest !== archive.sha256) {
      throw new Error(
        `${archive.url} has the wrong SHA-256. Expected ${archive.sha256}, got ${digest}`,
      );
    }

    await mkdir(unpacked);
    await run("tar", [
      "-xzf",
      file,
      "-C",
      unpacked,
      `--strip-components=${tool.strip}`,
      ...tool.members(platform),
    ]);
    await rm(target, { recursive: true, force: true });
    await rename(unpacked, target).catch((error: unknown) => {
      if (!isComplete(target, tool)) {
        throw error;
      }
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function removeOldVersions(root: string, platform: Platform): Promise<void> {
  const wanted = new Set(Object.values(tools).map((tool) => toolFolder(root, tool)));
  const folder = dirname(toolFolder(root, tools.blood, platform));
  const present = await readdir(folder);

  await Promise.all(
    present
      .filter((name) => !name.startsWith(".new-"))
      .map((name) => join(folder, name))
      .filter((path) => !wanted.has(path))
      .map((path) => rm(path, { recursive: true, force: true })),
  );
}

export function installBrowser(root: string): void {
  try {
    execFileSync(
      process.execPath,
      [join(root, "node_modules/playwright/cli.js"), "install", "--only-shell", "chromium"],
      { stdio: "inherit" },
    );
  } catch (error) {
    throw new CouldNotRun("could not install Chromium for the browser tests, see the lines above", {
      cause: error,
    });
  }
}
