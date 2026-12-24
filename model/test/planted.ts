import { expect, test } from "vite-plus/test";

import { compare } from "../src/compare.ts";
import type { OpenCore } from "../src/core.ts";
import { placeOf } from "../src/failure.ts";
import type { Failure } from "../src/failure.ts";
import { fixedCases } from "../src/fixed.ts";
import { generate } from "../src/generate.ts";
import { printFailure, printOps } from "../src/print.ts";
import type { Op } from "../src/run.ts";
import { shrink } from "../src/shrink.ts";
import type { Shrunk } from "../src/shrink.ts";
import { same } from "../src/values.ts";
import { alsoBreaks, mismatches } from "./expected.ts";
import type { Mismatch } from "./expected.ts";
import { isWrongAnswer, openCore, wrongAnswers } from "./fixture-core.ts";
import type { WrongAnswer } from "./fixture-core.ts";
import { lastMoment } from "./moment.ts";
import { isWide, plantedSeeds } from "./seeds.ts";

const longest = 8;

/** The place, the values and the input that led to them. */
export const isWanted = (ops: ReadonlyArray<Op>, failure: Failure, wanted: Mismatch): boolean =>
  failure.op === wanted.op &&
  placeOf(failure) === wanted.where &&
  (!("expected" in wanted) || same(failure.expected ?? null, wanted.expected)) &&
  (!("got" in wanted) || same(failure.got ?? null, wanted.got)) &&
  wanted.when(lastMoment(ops.slice(0, failure.step + 1)), failure);

const sequencesFor = function* sequencesFor({ fixed }: Mismatch): Generator<ReadonlyArray<Op>> {
  if (fixed !== undefined) {
    const ops = fixedCases[fixed];

    if (!ops) {
      throw new Error(`no fixed case has the name ${fixed}`);
    }

    yield ops;

    return;
  }

  for (const seed of plantedSeeds) {
    yield generate(seed, 60);
  }
};

/**
 * Looks for the one mismatch that this break must give. Other mismatches do not count, and a core
 * that stops ends the search, because it proves nothing about the promise.
 */
export const findPlanted = (open: OpenCore, wrong: WrongAnswer): Shrunk => {
  const wanted = mismatches[wrong];
  const others = new Set<string>();

  for (const ops of sequencesFor(wanted)) {
    const failure = compare(open, ops);

    if (failure?.how === "stops") {
      throw new Error(`${wrong} stopped instead of a wrong answer:\n${printFailure(failure)}`);
    }

    if (failure && isWanted(ops, failure, wanted)) {
      const again = (some: ReadonlyArray<Op>): Failure | null => {
        const found = compare(open, some);

        return found && isWanted(some, found, wanted) ? found : null;
      };

      return shrink(ops, failure, again, {
        work: wanted.fixed === undefined || isWide ? 400_000 : 20_000,
      });
    }

    if (failure) {
      others.add(`${failure.op} ${placeOf(failure)}`);
    }
  }

  throw new Error(`${wrong} never gave its mismatch, only: ${[...others].join(", ") || "none"}`);
};

export const plantedNames = Object.keys(wrongAnswers).filter(isWrongAnswer);

const expectCaught = (wrong: WrongAnswer): void => {
  const { ops, failure, trouble } = findPlanted(() => openCore(wrong), wrong);
  expect(trouble).toBeNull();
  expect(compare(() => openCore(), ops)).toBeNull();

  if (wrong === "shared_between_cores") {
    return;
  }

  const text = `${printOps(ops)}\n${printFailure(failure)}`;
  expect(isWanted(ops, failure, mismatches[wrong]), text).toBeTruthy();
  expect(ops.length, text).toBeLessThanOrEqual(longest);
};

const takenFor = (wrong: WrongAnswer): ReadonlyArray<string> => {
  const taken = new Set<string>();

  const own = mismatches[wrong].fixed === undefined ? [] : [...sequencesFor(mismatches[wrong])];

  for (const ops of [...plantedSeeds.map((seed) => generate(seed, 60)), ...own]) {
    const failure = compare(() => openCore(wrong), ops);

    for (const other of failure ? plantedNames : []) {
      if (failure && isWanted(ops, failure, mismatches[other])) {
        taken.add(other);
      }
    }
  }

  return [...taken].filter(
    (other) => other !== wrong && !alsoBreaks[wrong]?.some((name) => name === other),
  );
};

/** Two files share the wrong answers, because files run at the same time. */
export const testHalf = (half: 0 | 1): void => {
  const names = plantedNames.filter((_, at) => at % 2 === half);

  test.for(names)("%s gives its own mismatch", expectCaught);

  test.for(names)("%s is not taken for another break", (wrong) => {
    expect(takenFor(wrong)).toEqual([]);
  });
};
