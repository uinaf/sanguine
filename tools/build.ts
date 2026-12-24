import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";

import { readSources, removeStamp, writeStamp } from "./built.ts";
import { CouldNotRun, exit, runMain } from "./exit.ts";

await runMain(async () => {
  const args = process.argv.slice(2);
  const output = args[args.indexOf("-o") + 1];

  if (!args.includes("-o") || output === undefined) {
    throw new CouldNotRun("use: node tools/build.ts ENTRY [options] -o FILE");
  }

  const sources = await readSources();

  await removeStamp(output);

  const child = spawn(
    process.execPath,
    [join(import.meta.dirname, "pinned.ts"), "blood", "build", ...args],
    { stdio: "inherit" },
  );

  await once(child, "exit");

  if (child.exitCode !== exit.ok) {
    return child.exitCode ?? exit.couldNotRun;
  }

  await writeStamp(output, sources);

  return exit.ok;
});
