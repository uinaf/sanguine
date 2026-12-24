import { expect, test } from "vite-plus/test";

import { check } from "../src/check.ts";
import { compare } from "../src/compare.ts";
import { decide, set, stored, wholeObject } from "../src/fixed.ts";
import { generate } from "../src/generate.ts";
import { checkInvariants } from "../src/invariants.ts";
import { maxSize } from "../src/messages.ts";
import { openModel } from "../src/model.ts";
import { mismatches } from "./expected.ts";
import { openCore } from "./fixture-core.ts";
import { isWanted, plantedNames } from "./planted.ts";
import { isWide, range } from "./seeds.ts";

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

const ascii = ["a", "b", "c", "d"];
const wide = ["a", "b", "c", "名"];

test.for<[string, ReadonlyArray<string>, number, string, number, ReadonlyArray<string>]>([
  [
    "a wide new name, 3 bytes over",
    ascii,
    374,
    "名 counts in bytes",
    102,
    ["new_name_has_no_size"],
  ],
  ["a wide old name, 3 bytes over", wide, 372, "a name that counts", 101, ["new_name_has_no_size"]],
  ["1 byte over, which fits in characters too", ascii, 374, "名 counts in bytes", 100, []],
])("a new name without a size gets the right name: %s", ([, names, free, name, length, labels]) => {
  const ops = [
    decide(1, [wholeObject("o", maxSize.canvasObject - free, names)]),
    stored,
    decide(2, [set("o", name, length)]),
  ];

  const failure = compare((attempt) => openCore("new_name_has_no_size", attempt), ops);

  expect(compare(() => openCore(), ops)).toBeNull();
  expect(
    plantedNames.filter((label) => failure && isWanted(ops, failure, mismatches[label])),
  ).toEqual(labels);
});
