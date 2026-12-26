import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, lstat, mkdir, readdir, rename, rm, stat, utimes } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

import { cacheFolder } from "./toolchain.ts";

const dayMs = 86_400_000;
const unusedMs = 14 * dayMs;
const temporary = ".new-";
const ending = ".tar.gz";

/**
 * Where setup keeps the archives of one user, for all checkouts. Our own Blood commands set
 * `XDG_CACHE_HOME` to the cache of the checkout, and that one does not count. Nothing when there is no
 * home folder.
 */
export function archivesFolder(
  root: string,
  { XDG_CACHE_HOME: cache = "", HOME: home = "" }: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (isAbsolute(cache) && cache !== cacheFolder(root)) {
    return join(cache, "sanguine");
  }

  return isAbsolute(home) ? join(home, ".cache/sanguine") : undefined;
}

const isDone = (work: Promise<unknown>): Promise<boolean> =>
  work.then(
    () => true,
    () => false,
  );

const isFile = (path: string): Promise<boolean> =>
  lstat(path).then(
    (found) => found.isFile(),
    () => false,
  );

/** One archive in the folder. Every problem with the folder only means a download. */
export type Kept = {
  /** Makes a copy that no other process knows. The caller checks and unpacks only this copy. */
  readonly copyTo: (file: string) => Promise<boolean>;
  readonly keep: (file: string) => Promise<void>;
  readonly remove: () => Promise<void>;
};

export function keptArchive(folder: string | undefined, name: string): Kept {
  if (folder === undefined) {
    return { copyTo: async () => false, keep: async () => {}, remove: async () => {} };
  }

  const path = join(folder, `${name}${ending}`);

  return {
    copyTo: async (file) => {
      const isCopied =
        (await isFile(path)) && (await isDone(copyFile(path, file, constants.COPYFILE_FICLONE)));

      if (isCopied) {
        const now = new Date();

        await isDone(utimes(path, now, now));
      }

      return isCopied;
    },
    keep: async (file) => {
      const fresh = join(folder, `${temporary}${randomUUID()}`);

      const isKept = await isDone(
        mkdir(folder, { recursive: true })
          .then(() => copyFile(file, fresh, constants.COPYFILE_FICLONE))
          .then(() => rename(fresh, path)),
      );

      if (!isKept) {
        await isDone(rm(fresh, { force: true }));
      }
    },
    remove: async () => {
      await isDone(rm(path, { force: true }));
    },
  };
}

const mostMs = (name: string): number =>
  name.startsWith(temporary) ? dayMs : name.endsWith(ending) ? unusedMs : Infinity;

/** Each use renews the time of an archive. A temporary file that is a day old has no setup any more. */
export async function removeUnused(folder: string | undefined): Promise<void> {
  if (folder === undefined) {
    return;
  }

  const names = await readdir(folder).catch(() => []);

  await Promise.all(
    names.map((name) =>
      isDone(
        stat(join(folder, name)).then(({ mtimeMs }) =>
          Date.now() - mtimeMs > mostMs(name) ? rm(join(folder, name)) : undefined,
        ),
      ),
    ),
  );
}
