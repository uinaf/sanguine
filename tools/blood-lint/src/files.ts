import { readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";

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

      if (skipped.has(entry.name)) {
        return [];
      }

      if (entry.isSymbolicLink()) {
        throw new CouldNotRun(`${inside} is a link, and the lint does not follow links`);
      }

      if (entry.isDirectory()) {
        return listFiles(inside);
      }

      return entry.name.endsWith(".blood") ? [inside] : [];
    }),
  );

  return files.flat();
}

function packageOf(file: string, packages: Set<string>): string | undefined {
  for (let folder = dirname(file); folder !== dirname(folder); folder = dirname(folder)) {
    if (packages.has(folder)) {
      return folder;
    }
  }

  return undefined;
}

export async function readSources(
  paths: Array<string>,
  hosts: Array<string>,
): Promise<Array<Source>> {
  const listed = await Promise.all(paths.map((path) => listFiles(resolve(path))));
  const files = [...new Set(listed.flat())].toSorted();

  if (files.length === 0) {
    throw new CouldNotRun(`there is no Blood file in ${paths.join(", ")}`);
  }

  const packages = new Set(
    files.flatMap((file) => (basename(file) === "package.blood" ? [dirname(file)] : [])),
  );

  const hostPackages = new Set(hosts.map((host) => resolve(host)));

  for (const host of hostPackages) {
    if (!packages.has(host)) {
      throw new CouldNotRun(
        `the host package ${relative(process.cwd(), host)} has no package.blood`,
      );
    }
  }

  return Promise.all(
    files.map(async (file) => ({
      path: relative(process.cwd(), file),
      bytes: await readFile(file),
      kind: manifests.has(basename(file)) ? ("manifest" as const) : ("source" as const),
      core:
        basename(file) !== "workspace.blood" && !hostPackages.has(packageOf(file, packages) ?? ""),
    })),
  );
}
