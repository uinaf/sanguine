import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";

import { CouldNotRun } from "../../exit.ts";
import type { Source } from "./lint.ts";

const manifests = new Set(["package.blood", "workspace.blood"]);
const skipped = new Set([".blood", ".git", ".cache", "node_modules", "dist"]);

async function listFiles(path: string): Promise<Array<string>> {
  const found = await stat(path).catch(() => undefined);

  if (found === undefined) {
    throw new CouldNotRun(`${path} does not exist`);
  }

  if (!found.isDirectory()) {
    return [path];
  }

  const entries = await readdir(path, { withFileTypes: true });

  const files = await Promise.all(
    entries.map(async (entry) => {
      const inside = join(path, entry.name);

      if (entry.isDirectory()) {
        return skipped.has(entry.name) ? [] : listFiles(inside);
      }

      return entry.name.endsWith(".blood") ? [inside] : [];
    }),
  );

  return files.flat();
}

function isInside(folder: string, file: string): boolean {
  return !relative(folder, file).startsWith("..");
}

export async function readSources(
  paths: Array<string>,
  hosts: Array<string>,
): Promise<Array<Source>> {
  const hostFolders = hosts.map((host) => resolve(host));
  const listed = await Promise.all(paths.map((path) => listFiles(resolve(path))));
  const files = [...new Set(listed.flat())].toSorted();

  if (files.length === 0) {
    throw new CouldNotRun(`there is no Blood file in ${paths.join(", ")}`);
  }

  for (const host of hostFolders) {
    if (!files.includes(join(host, "package.blood"))) {
      throw new CouldNotRun(
        `the host folder ${relative(process.cwd(), host)} has no package.blood`,
      );
    }
  }

  return Promise.all(
    files.map(async (file) => ({
      path: relative(process.cwd(), file),
      bytes: await readFile(file),
      kind: manifests.has(basename(file)) ? ("manifest" as const) : ("source" as const),
      core:
        basename(file) !== "workspace.blood" && !hostFolders.some((host) => isInside(host, file)),
    })),
  );
}
