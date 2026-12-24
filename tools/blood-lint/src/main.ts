import { join } from "node:path";
import { parseArgs } from "node:util";

import { thisCheckout } from "../../checkout.ts";
import { CouldNotRun, exit, runMain } from "../../exit.ts";
import { hosts } from "./hosts.ts";
import { run } from "./run.ts";

await runMain(async () => {
  const { positionals } = parseArgs({ allowPositionals: true });

  if (positionals.length === 0) {
    throw new CouldNotRun("name the folders to check: main.ts FOLDER...");
  }

  const { root } = thisCheckout();

  const { findings, unreadable, files } = await run(
    positionals,
    hosts.map((host) => join(root, host)),
  );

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
