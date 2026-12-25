import { expect } from "vite-plus/test";

import { compare } from "../src/compare.ts";
import { placeOf } from "../src/failure.ts";
import type { Op } from "../src/run.ts";
import type { Part } from "../src/values.ts";
import { openCore } from "./fixture-core.ts";

/** Where a planted break shows first. An undefined value can be anything. */
export type Row = readonly [step: number, where: string, expected: Part, got: Part];

export const expectRow = (
  wrong: string,
  ops: ReadonlyArray<Op>,
  [step, where, expected, got]: Row,
): void => {
  const failure = compare((attempt) => openCore(wrong, attempt), ops);

  expect(failure && [failure.step + 1, placeOf(failure)]).toEqual([step, where]);

  for (const [wanted, value] of [
    [expected, failure?.expected],
    [got, failure?.got],
  ]) {
    if (wanted !== undefined) {
      expect(value ?? null).toEqual(wanted);
    }
  }
};
