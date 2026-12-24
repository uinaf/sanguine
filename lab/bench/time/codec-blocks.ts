import {
  finite,
  minValue,
  number,
  object,
  parse,
  pipe,
  safeParse,
  strictObject,
  tuple,
} from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import { type Case, cases } from "./codec-cases.ts";

const Us = pipe(number(), finite(), minValue(Number.MIN_VALUE));
const Pair = tuple([Us, Us]);
const Block = object({ once: Pair, twice: Pair });
const Round = strictObject(Object.fromEntries(cases.map(({ name }) => [name, Block])));

/** Microseconds in the core for one edit. `twice` is a core that does each codec call twice. */
export type CodecBlock = { once: [number, number]; twice: [number, number] };

export type Measured = { edit: Case; blocks: ReadonlyArray<CodecBlock> };

/** A missing reading could turn "cannot tell" into a pass, so every round must have them all. */
export function readRounds(said: ReadonlyArray<string>, blocks: number): ReadonlyArray<Measured> {
  if (said.length !== blocks) {
    throw new CouldNotRun(`${said.length} blocks came back, and ${blocks} were asked for`);
  }

  const rounds = said.map((line, index) => {
    const round = safeParse(Round, parseLine(line, index));

    if (!round.success) {
      throw new CouldNotRun(`block ${index + 1} is not complete: ${round.issues[0].message}`);
    }

    return round.output;
  });

  return cases.map((edit) => ({
    edit,
    blocks: rounds.map((round) => parse(Block, round[edit.name])),
  }));
}

export function requireTwoCores(once: string, twice: string): void {
  if (once === twice) {
    throw new CouldNotRun("both cores are the same file, so there is nothing to compare");
  }
}

function parseLine(line: string, index: number): ReturnType<typeof JSON.parse> {
  try {
    return JSON.parse(line);
  } catch (cause) {
    throw new CouldNotRun(`block ${index + 1} is not JSON`, { cause });
  }
}
