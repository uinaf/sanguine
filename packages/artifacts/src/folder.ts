import node from "node:fs/promises";
import { dirname, join } from "node:path";

import { is, literal, object } from "valibot";

import { folder as limits } from "./budget.ts";
import { type Files, requireCanvas, requireName, type Sized } from "./files.ts";

export type Handle = {
  readonly writeFile: (content: Uint8Array) => Promise<void>;
  readonly sync: () => Promise<void>;
  readonly close: () => Promise<void>;
};

/** The part of `node:fs/promises` that reaches the disk. */
export type Disk = {
  readonly mkdir: (path: string) => Promise<void>;
  readonly open: (path: string, flags: string) => Promise<Handle>;
  readonly readdir: (
    path: string,
    options: { withFileTypes: true },
  ) => Promise<Array<{ name: string; isFile: () => boolean; isDirectory: () => boolean }>>;
  readonly readFile: (path: string) => Promise<Uint8Array>;
  readonly realpath: (path: string) => Promise<string>;
  readonly stat: (path: string) => Promise<{ size: number }>;
  readonly statfs: (path: string) => Promise<{ bavail: number; blocks: number; bsize: number }>;
};

const Exists = object({ code: literal("EEXIST") });
const Missing = object({ code: literal("ENOENT") });

/**
 * Only the server may write in this folder, because links in it are followed. Fails when the folder
 * is not there, or when it or a folder above it cannot be flushed.
 */
export async function openFolder(path: string, disk: Disk = node): Promise<Files> {
  const root = await disk.realpath(path);
  const remembered = new Set<string>();

  async function flush(folder: string): Promise<void> {
    const handle = await disk.open(folder, "r");

    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async function makeFolder(folder: string): Promise<void> {
    if (remembered.has(folder)) {
      return;
    }

    try {
      await disk.mkdir(folder);
    } catch (error) {
      if (!is(Exists, error)) {
        throw error;
      }
    }

    await flush(dirname(folder));

    if (remembered.size >= limits.rememberedFolders) {
      remembered.clear();
    }

    remembered.add(folder);
  }

  async function namesIn(folder: string, what: "files" | "folders"): Promise<Array<string>> {
    const form = what === "files" ? /^[0-9a-f]{32}$/u : /^[0-9a-f]{64}$/u;

    try {
      const found = await disk.readdir(folder, { withFileTypes: true });

      return found
        .filter((each) => (what === "files" ? each.isFile() : each.isDirectory()))
        .map(({ name }) => name)
        .filter((name) => form.test(name));
    } catch (error) {
      if (is(Missing, error)) {
        return [];
      }

      throw error;
    }
  }

  async function* list(canvas: string): AsyncGenerator<ReadonlyArray<Sized>> {
    requireCanvas(canvas);

    for (const artifact of await namesIn(join(root, canvas), "folders")) {
      const names = await namesIn(join(root, canvas, artifact), "files");

      for (let start = 0; start < names.length; start += limits.pageFiles) {
        yield await Promise.all(
          names.slice(start, start + limits.pageFiles).map(async (each) => {
            const name = `${canvas}/${artifact}/${each}`;
            const { size } = await disk.stat(join(root, name));

            return { name, size };
          }),
        );
      }
    }
  }

  let above = root;

  await flush(above);

  while (above !== dirname(above)) {
    above = dirname(above);
    await flush(above);
  }

  return {
    put: async (name, content) => {
      const file = join(root, requireName(name));
      const artifact = dirname(file);

      await makeFolder(dirname(artifact));
      await makeFolder(artifact);

      const handle = await disk.open(file, "wx");

      try {
        await handle.writeFile(content);
        await handle.sync();
      } finally {
        await handle.close();
      }

      await flush(artifact);
    },
    get: async (name) => {
      try {
        return await disk.readFile(join(root, requireName(name)));
      } catch (error) {
        if (is(Missing, error)) {
          return "missing";
        }

        throw error;
      }
    },
    list,
    space: async () => {
      const { bavail, blocks, bsize } = await disk.statfs(root);

      return { free: bavail * bsize, size: blocks * bsize };
    },
  };
}
