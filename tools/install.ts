import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

import { bloodSource, hasSource, sourceFolder } from "./blood-source.ts";
import { CouldNotRun } from "./exit.ts";
import { treeId } from "./git-tree.ts";
import { type Platform, type Tool, toolFolder, tools } from "./toolchain.ts";

const run = promisify(execFile);
const downloadAttempts = 3;
const downloadTimeoutMs = 900_000;
const downloadSilenceMs = 60_000;
const abandonedMs = 86_400_000;

async function downloadOnce(url: string, file: string, silenceMs: number): Promise<string> {
  const silent = new AbortController();

  const timer = setTimeout(() => {
    silent.abort(new Error(`the server said nothing for ${silenceMs / 1000} s`));
  }, silenceMs);

  try {
    const response = await fetch(url, {
      signal: AbortSignal.any([silent.signal, AbortSignal.timeout(downloadTimeoutMs)]),
    });

    if (!response.ok || response.body === null) {
      throw new Error(`the server answered ${response.status}`);
    }

    const hash = createHash("sha256");

    await pipeline(
      response.body,
      async function* (chunks: AsyncIterable<Uint8Array>) {
        for await (const chunk of chunks) {
          timer.refresh();
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(file),
    );

    return hash.digest("hex");
  } finally {
    clearTimeout(timer);
  }
}

export async function download(
  url: string,
  file: string,
  silenceMs = downloadSilenceMs,
): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await downloadOnce(url, file, silenceMs);
    } catch (error) {
      const why = Error.isError(error) ? error.message : String(error);
      const what = `could not download ${url}, try ${attempt} of ${downloadAttempts}: ${why}`;

      if (attempt === downloadAttempts) {
        throw new CouldNotRun(what, { cause: error });
      }

      console.error(what);
    }
  }
}

type Download = {
  name: string;
  url: string;
  target: string;
  strip: number;
  members: Array<string>;
  isComplete: () => boolean;
  checkArchive: (digest: string) => void;
  checkFiles: (folder: string) => Promise<void>;
};

async function installDownload(wanted: Download): Promise<void> {
  const { name, url, target, strip, members, isComplete, checkArchive, checkFiles } = wanted;

  if (isComplete()) {
    return;
  }

  await mkdir(dirname(target), { recursive: true });

  const scratch = await mkdtemp(join(dirname(target), ".new-"));

  try {
    console.log(`Downloading ${name}`);

    const file = join(scratch, "archive.tar.gz");
    const unpacked = join(scratch, "unpacked");

    checkArchive(await download(url, file));
    await mkdir(unpacked);
    await run("tar", ["-xzf", file, "-C", unpacked, `--strip-components=${strip}`, ...members]);
    await checkFiles(unpacked);

    if (isComplete()) {
      return;
    }

    await rm(target, { recursive: true, force: true });
    await rename(unpacked, target).catch((error: unknown) => {
      if (!isComplete()) {
        throw error;
      }
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function install(root: string, tool: Tool, platform: Platform): Promise<void> {
  const { url, sha256 } = tool.archives[platform];
  const target = toolFolder(root, tool, platform);

  await installDownload({
    ...{ name: `${tool.name} ${tool.version}`, url, target },
    ...{ strip: tool.strip, members: tool.members(platform) },
    isComplete: () => tool.programs.every(({ path }) => existsSync(join(target, path))),
    checkArchive: (digest) => {
      if (digest !== sha256) {
        throw new Error(`${url} has the wrong SHA-256. Expected ${sha256}, got ${digest}`);
      }
    },
    checkFiles: async () => {},
  });
}

export async function installSource(root: string, source = bloodSource): Promise<void> {
  const { version, commit, url, folders } = source;
  const target = sourceFolder(root, source);

  await installDownload({
    ...{ name: `the source of blood ${version}`, url, target },
    ...{ strip: 1, members: Object.keys(folders).map((folder) => `blood-${commit}/${folder}`) },
    isComplete: () => hasSource(root, source),
    checkArchive: () => {},
    checkFiles: async (unpacked) => {
      for (const [folder, expected] of Object.entries(folders)) {
        const id = await treeId(join(unpacked, folder));

        if (id !== expected) {
          throw new Error(
            `${url} has other files in ${folder} than commit ${commit}. Expected the tree ${expected}, got ${id}`,
          );
        }
      }
    },
  });
}

const isAbandoned = (path: string): Promise<boolean> =>
  stat(path).then(
    ({ mtimeMs }) => Date.now() - mtimeMs > abandonedMs,
    () => false,
  );

export async function removeOldVersions(root: string, platform: Platform): Promise<void> {
  const wanted = new Set([
    ...Object.values(tools).map((tool) => toolFolder(root, tool)),
    sourceFolder(root),
  ]);

  const folder = dirname(toolFolder(root, tools.blood, platform));
  const present = await readdir(folder);

  await Promise.all(
    present.map(async (name) => {
      const path = join(folder, name);
      const isOld = name.startsWith(".new-") ? await isAbandoned(path) : !wanted.has(path);

      if (isOld) {
        await rm(path, { recursive: true, force: true });
      }
    }),
  );
}
