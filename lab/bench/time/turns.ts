import { parseArgs } from "node:util";

import { CouldNotRun } from "../../../tools/exit.ts";
import { usualBlocks } from "./judge.ts";

export type Turns<Round> = { old: [Round, Round]; new: [Round, Round] };

type Play<Round> = () => Promise<Round>;

/** Old, new, new, old, or the other way round. So a machine that gets slower favours neither. */
export async function takeTurns<Round>(
  old: Play<Round>,
  now: Play<Round>,
  oldFirst: boolean,
): Promise<Turns<Round>> {
  const [outer, inner] = oldFirst ? [old, now] : [now, old];
  const first = await outer();
  const second = await inner();
  const third = await inner();
  const fourth = await outer();

  return oldFirst
    ? { old: [first, fourth], new: [second, third] }
    : { old: [second, third], new: [first, fourth] };
}

/** The revisions and options that both timed checks take. */
export function readArguments(usage: string): {
  revisions: Array<string>;
  plant: string | undefined;
  blocks: number;
} {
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
