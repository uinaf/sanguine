import { expect, test } from "vite-plus/test";

import { check } from "../src/check.ts";
import type { Found } from "../src/check.ts";
import { generate } from "../src/generate.ts";
import { checkInvariants } from "../src/invariants.ts";
import { openModel } from "../src/model.ts";
import { printFailure, printOps } from "../src/print.ts";
import { openCore } from "./fixture-core.ts";
import { isWide, plantedSeeds, range } from "./seeds.ts";

const expectSame = (found: Found | null): void => {
  expect(found ? `${printOps(found.ops)}\n${printFailure(found.failure)}` : "").toBe("");
};

test.for(plantedSeeds)("two correct cores give the same answers in seed %d", (seed) => {
  expectSame(check(() => openCore(), { seed, sequences: 1, steps: 60, fixed: false }).found);
});

test.runIf(isWide)("two correct cores give the same answers in the fixed cases", () => {
  expectSame(check(() => openCore(), { seed: 1, sequences: 0, steps: 60, fixed: true }).found);
});

test("a run that is too short names the cases that never occurred", () => {
  const { coverage, found } = check(() => openCore(), {
    seed: 1,
    sequences: 1,
    steps: 1,
    fixed: false,
  });

  expect(found).toBeNull();
  expect(coverage.missing()).toContain("refused numberReused");
  expect(coverage.missing()).not.toContain("refused canvasFull");
});

test("a resend with other changes repeats the old refusal, and that breaks no promise", () => {
  const { found } = check(() => openCore(), { seed: 4150, sequences: 1, steps: 60, fixed: false });

  expect(found).toBeNull();
});

test.for(range(1000, isWide ? 1019 : 1002))("the model keeps its promises in seed %d", (seed) => {
  expect(checkInvariants(openModel, generate(seed, 60))).toBeNull();
});
