import { parseArgs } from "node:util";

import { CouldNotRun, exit, runMain } from "../../exit.ts";
import { readSources } from "./files.ts";
import { lint } from "./lint.ts";
import { loadBuilt } from "./load.ts";

await runMain(async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { host: { type: "string", multiple: true, default: [] } },
  });

  if (positionals.length === 0) {
    throw new CouldNotRun("name the folders to check: main.ts [--host FOLDER]... FOLDER...");
  }

  const sources = await readSources(positionals, values.host);
  const { parser, std } = await loadBuilt();
  const { findings, unreadable } = lint(parser, std, sources);

  for (const { path, line, column, rule, message } of findings) {
    console.error(`${path}:${line}:${column}: ${rule}: ${message}`);
  }

  for (const { path, line, column, reason } of unreadable) {
    console.error(`${path}:${line}:${column}: could not read this file: ${reason}`);
  }

  if (unreadable.length > 0) {
    throw new CouldNotRun(`${unreadable.length} of ${sources.length} files were not checked`);
  }

  if (findings.length > 0) {
    console.error(`Unsafe patterns: ${findings.length}. Blood files checked: ${sources.length}`);

    return exit.failed;
  }

  console.log(`Unsafe patterns: 0. Blood files checked: ${sources.length}`);

  return exit.ok;
});
