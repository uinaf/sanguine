import { readBuilt } from "../../built.ts";
import { CouldNotRun } from "../../exit.ts";
import { type Knowledge, learn } from "./knowledge.ts";
import { loadParser, type Parser } from "./parser.ts";

export async function loadBuilt(): Promise<{ parser: Parser; std: Knowledge }> {
  const parser = await loadParser(await readBuilt("parser"));
  const std = parser.source(await readBuilt("parser", "std.blood"));

  if (std.tag === "refused") {
    throw new CouldNotRun(`cannot read the signatures of std: ${std.reason}`);
  }

  return { parser, std: learn([{ path: "std", root: std.root, host: false, line: () => 0 }]) };
}
