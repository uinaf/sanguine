import { expect, test } from "vite-plus/test";

import { check } from "../src/check.ts";
import type { Found } from "../src/check.ts";
import { compare } from "../src/compare.ts";
import { Coverage } from "../src/coverage.ts";
import { fixedCases } from "../src/fixed.ts";
import { generate } from "../src/generate.ts";
import { checkInvariants } from "../src/invariants.ts";
import { openModel } from "../src/model.ts";
import { printFailure, printOps } from "../src/print.ts";
import { openCore } from "./fixture-core.ts";
import { isWide, range, verifySeeds } from "./seeds.ts";

const expectSame = (found: Found | null): void => {
  expect(found ? `${printOps(found.ops)}\n${printFailure(found.failure)}` : "").toBe("");
};

const coverage = new Coverage();

const verified = [
  ...verifySeeds.map((seed) => ({ name: `seed ${seed}`, makeOps: () => generate(seed, 60) })),
  ...Object.entries(fixedCases).map(([name, ops]) => ({ name, makeOps: () => ops })),
];

test.for(verified)("two correct cores agree in what verify runs: $name", ({ makeOps }) => {
  coverage.startSequence();
  expect(compare(() => openCore(), makeOps(), coverage)).toBeNull();
});

test("every listed case occurs in what verify runs", () => {
  expect(coverage.missing()).toEqual([]);
});

test.runIf(isWide).for(Object.keys(fixedCases))("a correct core keeps its promises: %s", (name) => {
  expect(checkInvariants(() => openCore(), fixedCases[name] ?? [])).toBeNull();
});

test.runIf(isWide).for(range(1, 100))("two correct cores agree in seed %d", (seed) => {
  expectSame(check(() => openCore(), { seed, sequences: 1, steps: 60, fixed: false }).found);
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
