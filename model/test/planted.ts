import { expect } from "vite-plus/test";

import { check } from "../src/check.ts";
import { printFailure, printOps } from "../src/print.ts";
import { openCore } from "./fixture-core.ts";
import type { WrongAnswer } from "./fixture-core.ts";

/**
 * The unbroken fixture passes these sequences in fixture.test.ts, so a failure here is the plant.
 * With 0 generated sequences, only the fixed cases run.
 */
export const expectCaught = (
  wrong: WrongAnswer,
  where: string,
  longest: number,
  sequences = 60,
): void => {
  const { found } = check(() => openCore(wrong), { seed: 1, sequences, steps: 60 });

  if (!found) {
    throw new Error(`${wrong} got through ${sequences} sequences`);
  }

  const text = `${printOps(found.ops)}\n${printFailure(found.failure)}`;
  expect(found.failure.where, text).toContain(where);
  expect(found.ops.length, text).toBeLessThanOrEqual(longest);
};
