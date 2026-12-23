import { expect, test } from "vite-plus/test";

import { check } from "../src/check.ts";
import { generate } from "../src/generate.ts";
import { checkInvariants } from "../src/invariants.ts";
import { openModel } from "../src/model.ts";
import { printFailure, printOps } from "../src/print.ts";
import { openCore } from "./fixture-core.ts";

test("two correct cores give the same answers, and every reachable case occurs", () => {
  const { coverage, found } = check(() => openCore(), {
    seed: 1,
    sequences: 100,
    steps: 60,
    fixed: true,
  });

  const text = found ? `${printOps(found.ops)}\n${printFailure(found.failure)}` : "";
  expect(text).toBe("");
  expect(coverage.missing()).toEqual([]);
}, 600_000);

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
}, 60_000);

test("a resend with other changes repeats the old refusal, and that breaks no promise", () => {
  const { found } = check(() => openCore(), { seed: 4150, sequences: 1, steps: 60, fixed: false });

  expect(found).toBeNull();
}, 60_000);

test("the model keeps the promises of section 9", () => {
  for (let seed = 1000; seed < 1020; seed += 1) {
    expect(checkInvariants(openModel, generate(seed, 60)), `seed ${seed}`).toBeNull();
  }
}, 600_000);
