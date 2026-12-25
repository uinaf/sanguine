import { rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { CouldNotRun, exit } from "../../../tools/exit.ts";
import { stopEverything } from "../../../tools/run.ts";
import { usualBlocks } from "./judge.ts";

export const blocksUsage = `--blocks   an even number, ${usualBlocks} or more. More blocks can answer what ${usualBlocks} cannot`;

type Command = { revisions: ReadonlyArray<string>; plant: string | undefined; blocks: number };

export function readCommand(usage: string): Command {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { plant: { type: "string" }, blocks: { type: "string" } },
  });

  const blocks = values.blocks === undefined ? usualBlocks : Number(values.blocks);

  if (!Number.isSafeInteger(blocks) || blocks < usualBlocks || blocks % 2 !== 0) {
    throw new CouldNotRun(usage);
  }

  return { revisions: positionals, plant: values.plant, blocks };
}

/** Works in a new folder and removes it at the end, also when somebody stops the command. */
export async function workInFolder<Result>(
  name: string,
  work: (folder: string) => Promise<Result>,
): Promise<Result> {
  const folder = await mkdtemp(join(tmpdir(), `${name}-`));

  const stop = () => {
    stopEverything();
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    process.exit(exit.couldNotRun);
  };

  process.once("SIGINT", stop).once("SIGTERM", stop);

  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
