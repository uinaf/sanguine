import { expect, test } from "vite-plus/test";

import { check } from "../src/check.ts";
import { printFailure, printOps } from "../src/print.ts";
import { isWrongAnswer, openCore, wrongAnswers } from "./fixture-core.ts";
import type { WrongAnswer } from "./fixture-core.ts";

const atTheLimits: ReadonlySet<WrongAnswer> = new Set([
  "entry_limit_off_by_one",
  "size_before_changes",
  "names_have_no_size",
  "full_object_stays",
]);

const longest = 6;

const expectCaught = (wrong: WrongAnswer): void => {
  const sequences = atTheLimits.has(wrong) ? 0 : 60;
  const plan = { seed: 1, sequences, steps: 60, fixed: atTheLimits.has(wrong) };
  const { found } = check(() => openCore(wrong), plan);

  if (!found) {
    throw new Error(`${wrong} got through ${sequences} sequences`);
  }

  if (wrong === "shared_between_cores") {
    return;
  }

  const text = `${printOps(found.ops)}\n${printFailure(found.failure)}`;
  expect(found.ops.length, text).toBeLessThanOrEqual(longest);
};

/** Two files share the wrong answers, because files run at the same time. */
export const testHalf = (half: 0 | 1): void => {
  const names = Object.keys(wrongAnswers).filter(isWrongAnswer);

  test.for(names.filter((_, at) => at % 2 === half))(
    "catches %s",
    { timeout: 120_000 },
    expectCaught,
  );
};
