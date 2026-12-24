import { readSources } from "./files.ts";
import { lint, type Report } from "./lint.ts";
import { loadBuilt } from "./load.ts";

/** Checks every Blood file in `paths`. `hosts` are the folders of the packages next to a host. */
export async function run(
  paths: Array<string>,
  hosts: Array<string>,
): Promise<Report & { files: number }> {
  const { parser, std } = await loadBuilt();
  const sources = await readSources(paths, hosts, parser);

  return { ...lint(parser, std, sources), files: sources.length };
}
