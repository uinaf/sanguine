import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";

import { CouldNotRun } from "../../exit.ts";
import type { Source } from "./lint.ts";
import { membersIn } from "./manifest.ts";
import type { Parser } from "./parser.ts";

const manifests = new Set(["package.blood", "workspace.blood"]);
const built = new Set(["node_modules", "dist"]);

const here = (path: string): string => relative(process.cwd(), path);

const isHidden = (name: string): boolean => name.startsWith(".");

async function listFiles(path: string, skipped: Set<string>): Promise<Array<string>> {
  const found = await lstat(path).catch(() => undefined);

  if (found === undefined) {
    throw new CouldNotRun(`${here(path)} does not exist`);
  }

  if (found.isSymbolicLink()) {
    throw new CouldNotRun(`${here(path)} is a link, and the lint does not follow links`);
  }

  if (!found.isDirectory()) {
    return path.endsWith(".blood") ? [path] : [];
  }

  const names = await readdir(path);
  const inPackage = names.includes("package.blood");

  const files = await Promise.all(
    names
      .filter((name) => !isHidden(name) && (inPackage || !skipped.has(name)))
      .map((name) => listFiles(join(path, name), inPackage ? new Set() : skipped)),
  );

  return files.flat();
}

async function foldersIn(path: string, isDeep: boolean): Promise<Array<string>> {
  const entries = await readdir(path, { withFileTypes: true });

  const folders = entries
    .filter((entry) => !isHidden(entry.name) && (entry.isDirectory() || entry.isSymbolicLink()))
    .map(({ name }) => join(path, name));

  const deeper = isDeep ? await Promise.all(folders.map((folder) => foldersIn(folder, true))) : [];

  return [...folders, ...deeper.flat()];
}

async function foldersOf(root: string, member: string): Promise<Array<string>> {
  const [, parent = "", stars] = /^(?:(.*)\/)?(\*\*?)$/u.exec(member) ?? [];

  if (stars === undefined) {
    return [join(root, member)];
  }

  const folders = await foldersIn(join(root, parent), stars === "**");

  const packages = await Promise.all(
    folders.map(async (folder) =>
      (await lstat(join(folder, "package.blood")).catch(() => undefined)) === undefined
        ? []
        : [folder],
    ),
  );

  return packages.flat();
}

async function readMembers(manifest: string, parser: Parser): Promise<Array<string>> {
  const root = dirname(manifest);
  const members = membersIn(manifest, await readFile(manifest), parser);
  const folders = await Promise.all(members.map((member) => foldersOf(root, member)));

  const files = await Promise.all(
    folders.flat().map(async (folder) => {
      const inside = await listFiles(folder, new Set());

      if (!inside.includes(join(folder, "package.blood"))) {
        throw new CouldNotRun(
          `${here(manifest)} names ${here(folder)}, which has no package.blood`,
        );
      }

      if ((await realpath(folder)) !== join(await realpath(root), relative(root, folder))) {
        throw new CouldNotRun(
          `${here(folder)} is behind a link, and the lint does not follow links`,
        );
      }

      return inside;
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
  parser: Parser,
): Promise<Array<Source>> {
  const listed = (await Promise.all(paths.map((path) => listFiles(resolve(path), built)))).flat();

  const members = await Promise.all(
    listed
      .filter((file) => basename(file) === "workspace.blood")
      .map((manifest) => readMembers(manifest, parser)),
  );

  const files = [...new Set([...listed, ...members.flat()])].toSorted();

  if (files.length === 0) {
    throw new CouldNotRun(`there is no Blood file in ${paths.join(", ")}`);
  }

  const packages = new Set(
    files.flatMap((file) => (basename(file) === "package.blood" ? [dirname(file)] : [])),
  );

  const hostPackages = new Set(hosts.map((host) => resolve(host)));

  for (const host of hostPackages) {
    if ((await lstat(join(host, "package.blood")).catch(() => undefined)) === undefined) {
      throw new CouldNotRun(`the host package ${here(host)} has no package.blood`);
    }
  }

  return Promise.all(
    files.map(async (file) => ({
      path: here(file),
      bytes: await readFile(file),
      kind: manifests.has(basename(file)) ? ("manifest" as const) : ("source" as const),
      core:
        basename(file) !== "workspace.blood" && !hostPackages.has(packageOf(file, packages) ?? ""),
    })),
  );
}
