import { parseArgs } from "node:util";

import { CouldNotRun, exit, runMain } from "../../exit.ts";
import { readSources } from "./files.ts";
import { lint } from "./lint.ts";
import { loadBuilt } from "./load.ts";

await runMain(async () => {
  const { positionals } = parseArgs({ allowPositionals: true });

  if (positionals.length === 0) {
    throw new CouldNotRun("name the folders to check: main.ts FOLDER...");
  }

  const { parser, std } = await loadBuilt();
  const sources = await readSources(positionals, parser);
  const { findings, unreadable } = lint(parser, std, sources);
  const files = sources.length;

  for (const { path, line, column, rule, message } of findings) {
    console.error(`${path}:${line}:${column}: ${rule}: ${message}`);
  }

  for (const { path, line, column, reason } of unreadable) {
    console.error(`${path}:${line}:${column}: could not read this file: ${reason}`);
  }

  if (unreadable.length > 0) {
    throw new CouldNotRun(`${unreadable.length} of ${files} files were not checked`);
  }

  if (findings.length > 0) {
    console.error(`Unsafe patterns: ${findings.length}. Blood files checked: ${files}`);

    return exit.failed;
  }

  console.log(`Unsafe patterns: 0. Blood files checked: ${files}`);

  return exit.ok;
});
