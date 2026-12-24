import {
  finite,
  maxValue,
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
const Part = pipe(Us, maxValue(1));
const Block = object({ core: Pair, share: tuple([Part, Part]) });
const Round = strictObject(Object.fromEntries(cases.map(({ name }) => [name, Block])));

/** For two canvases: microseconds in the core for one edit, and the part of the messages in them. */
export type CodecBlock = { core: [number, number]; share: [number, number] };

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

function parseLine(line: string, index: number): ReturnType<typeof JSON.parse> {
  try {
    return JSON.parse(line);
  } catch (cause) {
    throw new CouldNotRun(`block ${index + 1} is not JSON`, { cause });
  }
}
