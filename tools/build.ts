import { resolve } from "node:path";

import { endLike, runBlood } from "./blood.ts";
import { readSources, removeStamp, writeStamp } from "./built.ts";
import { CouldNotRun, exit, runMain } from "./exit.ts";

await runMain(async () => {
  const args = process.argv.slice(2);
  const output = args[args.indexOf("-o") + 1];

  if (!args.includes("-o") || output === undefined) {
    throw new CouldNotRun("use: node tools/build.ts ENTRY [options] -o FILE");
  }

  const file = resolve(output);
  const sources = await readSources(file);

  await removeStamp(file);

  const ended = await runBlood(["build", ...args]);

  if ("code" in ended && ended.code === exit.ok) {
    await writeStamp(file, sources);
  }

  return endLike(ended);
});
