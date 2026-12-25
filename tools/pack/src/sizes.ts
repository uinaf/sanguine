import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { number, parse, record, string } from "valibot";

import { CouldNotRun } from "../../exit.ts";
import type { Packed } from "./pack.ts";
import { run } from "./run.ts";

const file = join(import.meta.dirname, "../sizes.json");
const allowed = 1.25;

type Sizes = Record<string, number>;

/** The unpacked bytes, because the packed ones change with the version of zlib. */
async function sizeOf(tarball: string): Promise<number> {
  const { code, output, problems } = await run("tar", ["-tvzf", tarball], ".", { LC_ALL: "C" });

  if (code !== 0) {
    throw new CouldNotRun(`tar cannot read ${tarball}: ${problems}`);
  }

  return output
    .trim()
    .split("\n")
    .filter((line) => !line.endsWith(".wasm"))
    .map((line) => Number(/\s(?<size>\d+)\s+(?:\w{3}\s+\d+|\d{4}-)/u.exec(line)?.groups?.["size"]))
    .reduce((sum, size) => sum + size, 0);
}

/** The code of each package. The core itself has a ceiling of its own. */
export const measure = async (packed: ReadonlyArray<Packed>): Promise<Sizes> =>
  Object.fromEntries(
    await Promise.all(
      packed.map(
        async ({ manifest, tarball }) => [manifest.name, await sizeOf(tarball)] as const,
      ),
    ),
  );

export const readSizes = async (): Promise<Sizes> =>
  parse(record(string(), number()), JSON.parse(await readFile(file, "utf8")));

export const keepSizes = (sizes: Sizes): Promise<void> =>
  writeFile(file, `${JSON.stringify(sizes, null, 2)}\n`);

export const compareSizes = (known: Sizes, now: Sizes): Array<string> =>
  [...new Set([...Object.keys(known), ...Object.keys(now)])].flatMap((name) => {
    const [before = 0, after = 0] = [known[name], now[name]];

    return after <= before * allowed && before <= after * allowed
      ? []
      : [`${name} had ${before} bytes and has ${after}`];
  });
