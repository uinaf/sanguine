import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { CouldNotRun } from "../../exit.ts";
import { loadParser, type Parser } from "./parser.ts";
import type { Node } from "./tree.ts";

const built = join(import.meta.dirname, "../dist");

function readBuilt(name: string): Promise<Uint8Array<ArrayBuffer>> {
  return readFile(join(built, name)).catch((error: unknown) => {
    throw new CouldNotRun(
      "the Blood parser is not built. Run: vp run @sanguine.build/blood-lint#build",
      { cause: error },
    );
  });
}

export async function loadBuilt(): Promise<{ parser: Parser; std: Array<Node> }> {
  const parser = await loadParser(await readBuilt("parser.wasm"));
  const std = parser.source(await readBuilt("std.blood"));

  if (std.tag === "refused") {
    throw new CouldNotRun(`cannot read the signatures of std: ${std.reason}`);
  }

  return { parser, std: [std.root] };
}
