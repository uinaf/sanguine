import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { array, literal, object, parse, string } from "valibot";

import { programs } from "../../blood/vite.config.ts";
import type { Copy } from "./check.ts";
import { run } from "../../tools/run.ts";

const limitMs = 60_000;

const Why = object({
  name: string(),
  source: object({ kind: literal("workspace"), path: string() }),
  chains: array(object({ nodes: array(string()) })),
});

/** Asks the compiler which programs hold a package, and gives all of them when that is unclear. */
export async function findPrograms({ root, env }: Copy, folder: string): Promise<Array<string>> {
  const all = Object.keys(programs);
  const blood = join(root, "blood");
  const text = await readFile(join(blood, folder, "package.blood"), "utf8").catch(() => "");
  const name = /^\s*name: "(?<name>[^"]+)"/mu.exec(text)?.groups?.["name"];

  if (name === undefined) {
    return all;
  }

  const { ok, output } = await run(
    process.execPath,
    ["../tools/pinned.ts", "blood", "pkg", "why", name, "--json"],
    { cwd: blood, env, limitMs },
  );

  if (!ok) {
    return all;
  }

  const { source, chains } = parse(Why, JSON.parse(output));
  const holders = new Set(chains.flatMap(({ nodes }) => nodes));
  const found = all.filter((program) => holders.has(program));

  return source.path === folder && found.length > 0 ? found : all;
}
