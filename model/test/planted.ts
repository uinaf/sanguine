import { expect } from "vite-plus/test";

import { check } from "../src/check.ts";
import { printFailure, printOps } from "../src/print.ts";
import { openCore } from "./fixture-core.ts";
import type { WrongAnswer } from "./fixture-core.ts";

const plan = { seed: 1, sequences: 60, steps: 60 };

/** The unbroken fixture passes the same plan in fixture.test.ts, so a failure here is the plant. */
export const expectCaught = (wrong: WrongAnswer, where: string, longest: number): void => {
  const { found } = check(() => openCore(wrong), plan);

  if (!found) {
    throw new Error(`${wrong} got through ${plan.sequences} sequences`);
  }

  const text = `${printOps(found.ops)}\n${printFailure(found.failure)}`;
  expect(found.failure.where, text).toContain(where);
  expect(found.ops.length, text).toBeLessThanOrEqual(longest);
};
