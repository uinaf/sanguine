import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

import { thisCheckout } from "./checkout.ts";
import { CouldNotRun, exit, runMain } from "./exit.ts";
import { checkNode } from "./prerequisites.ts";
import { currentPlatform, type Platform, type Tool, toolFolder, tools } from "./toolchain.ts";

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

async function install(root: string, tool: Tool, platform: Platform): Promise<void> {
  const target = toolFolder(root, tool);

  if (existsSync(target)) {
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
    await rename(unpacked, target).catch((error: unknown) => {
      if (!existsSync(target)) {
        throw error;
      }
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function removeOldVersions(root: string): Promise<void> {
  const wanted = new Set(Object.values(tools).map((tool) => toolFolder(root, tool)));
  const folder = dirname(toolFolder(root, tools.blood));
  const present = await readdir(folder);

  await Promise.all(
    present
      .filter((name) => !name.startsWith(".new-"))
      .map((name) => join(folder, name))
      .filter((path) => !wanted.has(path))
      .map((path) => rm(path, { recursive: true, force: true })),
  );
}

await runMain(async () => {
  const { root } = thisCheckout();
  const platform = currentPlatform();
  const node = await checkNode(root);

  if (node.tag === "wrong") {
    console.error(`${node.name}: ${node.problem}. ${node.fix}`);

    return exit.failed;
  }

  await Promise.all(Object.values(tools).map((tool) => install(root, tool, platform)));
  await removeOldVersions(root);
  console.log("Setup is complete");

  return exit.ok;
});
