import { glob, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { array, looseObject, parse, record, string } from "valibot";
import { parseSync } from "vite-plus";

import { root } from "../../built.ts";
import { CouldNotRun } from "../../exit.ts";

const file = join(import.meta.dirname, "../names.json");
const manifest = looseObject({ name: string(), exports: record(string(), string()) });

/** Each public name of an entry, as `type Name` or `value Name`. */
export function namesIn(path: string, source: string): Array<string> {
  const { module, errors } = parseSync(path, source);

  if (errors.length > 0) {
    throw new CouldNotRun(`cannot read ${path}: ${errors[0]?.message ?? ""}`);
  }

  return module.staticExports
    .flatMap(({ entries }) => entries)
    .map(({ exportName, isType }) => {
      if (exportName.name === null) {
        throw new CouldNotRun(`${path} exports without a name. Name each export of an entry`);
      }

      return `${isType ? "type" : "value"} ${exportName.name}`;
    })
    .toSorted();
}

type Names = Record<string, ReadonlyArray<string>>;

/** The names of every entry in `packages/`. */
export async function readNames(): Promise<Names> {
  const names: Array<[string, Array<string>]> = [];

  for await (const path of glob("packages/*/package.json", { cwd: root })) {
    const { name, exports } = parse(manifest, JSON.parse(await readFile(join(root, path), "utf8")));

    for (const [entry, target] of Object.entries(exports)) {
      if (target.endsWith(".ts")) {
        const source = join(dirname(path), target);

        names.push([
          join(name, entry),
          namesIn(source, await readFile(join(root, source), "utf8")),
        ]);
      }
    }
  }

  return Object.fromEntries(names.toSorted(([a], [b]) => (a < b ? -1 : 1)));
}

export const readKnownNames = async (): Promise<Names> =>
  parse(record(string(), array(string())), JSON.parse(await readFile(file, "utf8")));

export const keepNames = async (): Promise<void> =>
  writeFile(file, `${JSON.stringify(await readNames(), null, 2)}\n`);
