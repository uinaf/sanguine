import { cp, readdir, readFile, rename, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { filesOf, isVersion, versionsIn } from "./protocol.ts";
import { firstChange } from "./tokens.ts";

export const FROZEN = "proto/frozen";

export const readIfThere = async (path: string): Promise<string | undefined> =>
  readFile(path, "utf8").catch(() => undefined);

const frozenIn = async (root: string) =>
  readdir(join(root, FROZEN), { withFileTypes: true }).catch(() => []);

export const checkFrozen = async (root: string): Promise<ReadonlyArray<string>> => {
  const problems: Array<string> = [];

  for (const { name: version } of await frozenIn(root)) {
    const copy = join(root, FROZEN, version);
    const files = isVersion(version) ? filesOf(version) : [];
    const inside = await readdir(copy, { recursive: true, withFileTypes: true }).catch(() => []);
    const found = inside.flatMap((entry) => (entry.isDirectory() ? [] : [entry]));

    const strange = found.filter(
      (entry) =>
        !entry.isFile() || !files.includes(relative(copy, join(entry.parentPath, entry.name))),
    );

    if (files.length === 0 || strange.length > 0) {
      problems.push(`${FROZEN}/${version} holds more than the files of one protocol`);
    }

    for (const file of files) {
      const frozen = await readIfThere(join(copy, file));
      const current = await readIfThere(join(root, "proto", file));

      if (frozen === undefined) {
        problems.push(`${FROZEN}/${version}/${file} is gone`);
        continue;
      }

      const change = current === undefined ? "it is gone" : firstChange(frozen, current);

      if (change !== undefined) {
        problems.push(`proto/${file} is frozen with ${version}: ${change}`);
      }
    }
  }

  return problems;
};

export const freeze = async (root: string): Promise<void> => {
  const frozen = new Set((await frozenIn(root)).map(({ name }) => name));

  for (const version of await versionsIn(root)) {
    if (frozen.has(version)) {
      continue;
    }

    const part = join(root, FROZEN, `${version}.part`);
    await rm(part, { recursive: true, force: true });

    for (const file of filesOf(version)) {
      await cp(join(root, "proto", file), join(part, file));
    }

    await rename(part, join(root, FROZEN, version));
  }
};
