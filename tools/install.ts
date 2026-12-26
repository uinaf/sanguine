import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Writable } from "node:stream";
import { promisify } from "node:util";
import { createGunzip } from "node:zlib";

import { keptArchive } from "./archives.ts";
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

async function digestOf(file: string): Promise<string> {
  const hash = createHash("sha256");

  await pipeline(createReadStream(file), hash);

  return hash.digest("hex");
}

class WrongArchive extends Error {
  static is(error: Error): error is WrongArchive {
    return error.constructor === WrongArchive;
  }
}

async function requireWhole(file: string, url: string): Promise<void> {
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
  const gunzip = createGunzip();
  let isDamaged = false;

  gunzip.once("error", () => {
    isDamaged = true;
  });

  try {
    await pipeline(createReadStream(file), gunzip, nowhere);
  } catch (cause) {
    throw isDamaged ? new WrongArchive(`${url} is damaged or not complete`, { cause }) : cause;
  }
}

type Download = {
  name: string;
  key: string;
  url: string;
  target: string;
  strip: number;
  members: Array<string>;
  isComplete: () => boolean;
  checkArchive: (digest: string, file: string) => Promise<void>;
  checkFiles: (folder: string) => Promise<void>;
};

async function installDownload(wanted: Download, archives: string | undefined): Promise<void> {
  const { name, key, url, target, strip, members, isComplete, checkArchive, checkFiles } = wanted;

  if (isComplete()) {
    return;
  }

  await mkdir(dirname(target), { recursive: true });

  const scratch = await mkdtemp(join(dirname(target), ".new-"));

  try {
    const file = join(scratch, "archive.tar.gz");
    const unpacked = join(scratch, "unpacked");
    const kept = keptArchive(archives, key);

    const unpack = async (digest: string): Promise<void> => {
      await checkArchive(digest, file);
      await rm(unpacked, { recursive: true, force: true });
      await mkdir(unpacked);
      await run("tar", ["-xzf", file, "-C", unpacked, `--strip-components=${strip}`, ...members]);
      await checkFiles(unpacked);
    };

    const unpackKept = async (): Promise<boolean> => {
      if (!(await kept.copyTo(file))) {
        return false;
      }

      try {
        await unpack(await digestOf(file));

        return true;
      } catch (error) {
        if (!Error.isError(error) || !WrongArchive.is(error)) {
          throw error;
        }

        console.error(
          `The kept archive of ${name} is removed and downloaded again: ${error.message}`,
        );
        await kept.remove();

        return false;
      }
    };

    if (!(await unpackKept())) {
      console.log(`Downloading ${name}`);
      await rm(file, { force: true });
      await unpack(await download(url, file));
      await kept.keep(file);
    }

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

export async function install(
  root: string,
  tool: Tool,
  platform: Platform,
  archives: string | undefined,
): Promise<void> {
  const { url, sha256 } = tool.archives[platform];
  const target = toolFolder(root, tool, platform);

  const wanted: Download = {
    ...{ name: `${tool.name} ${tool.version}`, url, target },
    key: `${tool.name}-${tool.version}-${sha256}`,
    ...{ strip: tool.strip, members: tool.members(platform) },
    isComplete: () => tool.programs.every(({ path }) => existsSync(join(target, path))),
    checkArchive: async (digest) => {
      if (digest !== sha256) {
        throw new WrongArchive(`${url} has the wrong SHA-256. Expected ${sha256}, got ${digest}`);
      }
    },
    checkFiles: async () => {},
  };

  await installDownload(wanted, archives);
}

export async function installSource(
  root: string,
  archives: string | undefined,
  source = bloodSource,
): Promise<void> {
  const { version, commit, url, folders } = source;
  const target = sourceFolder(root, source);

  const wanted: Download = {
    ...{ name: `the source of blood ${version}`, url, target },
    key: `blood-source-${commit}`,
    ...{ strip: 1, members: Object.keys(folders).map((folder) => `blood-${commit}/${folder}`) },
    isComplete: () => hasSource(root, source),
    checkArchive: (_digest, file) => requireWhole(file, url),
    checkFiles: async (unpacked) => {
      for (const [folder, expected] of Object.entries(folders)) {
        const id = await treeId(join(unpacked, folder));

        if (id !== expected) {
          throw new WrongArchive(
            `${url} has other files in ${folder} than commit ${commit}. Expected the tree ${expected}, got ${id}`,
          );
        }
      }
    },
  };

  await installDownload(wanted, archives);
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
