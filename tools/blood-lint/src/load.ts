import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { CouldNotRun } from "../../exit.ts";
import { tools } from "../../toolchain.ts";
import { type Knowledge, learn } from "./knowledge.ts";
import { loadParser, type Parser } from "./parser.ts";

export const built = join(import.meta.dirname, "../dist");

const sources = join(import.meta.dirname, "../parser");
const build = "Run: vp run @sanguine.build/blood-lint#build";

/** Changes when the sources of the parser or the version of Blood change. */
export async function parserStamp(): Promise<string> {
  const hash = createHash("sha256").update(tools.blood.version);

  for (const name of (await readdir(sources)).toSorted()) {
    hash.update(`\0${name}\0`).update(await readFile(join(sources, name)));
  }

  return hash.digest("hex");
}

function readBuilt(folder: string, name: string): Promise<Buffer<ArrayBuffer>> {
  return readFile(join(folder, name)).catch((error: unknown) => {
    throw new CouldNotRun(`the Blood parser is not built. ${build}`, { cause: error });
  });
}

export async function loadBuilt(folder = built): Promise<{ parser: Parser; std: Knowledge }> {
  if ((await readBuilt(folder, "stamp")).toString() !== (await parserStamp())) {
    throw new CouldNotRun(`the built Blood parser is older than its sources. ${build}`);
  }

  const parser = await loadParser(await readBuilt(folder, "parser.wasm"));
  const std = parser.source(await readBuilt(folder, "std.blood"));

  if (std.tag === "refused") {
    throw new CouldNotRun(`cannot read the signatures of std: ${std.reason}`);
  }

  return { parser, std: learn([{ path: "std", root: std.root, host: false, line: () => 0 }]) };
}
