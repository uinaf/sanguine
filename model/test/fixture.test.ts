import { expect, test } from "vite-plus/test";

import { check } from "../src/check.ts";
import { compare } from "../src/compare.ts";
import { decide, fixedCases, set, stored, wholeObject } from "../src/fixed.ts";
import { generate } from "../src/generate.ts";
import { checkInvariants } from "../src/invariants.ts";
import { maxSize } from "../src/messages.ts";
import { openModel } from "../src/model.ts";
import { mismatches } from "./expected.ts";
import { openCore } from "./fixture-core.ts";
import { isWanted, plantedNames } from "./planted.ts";
import { isWide, range } from "./seeds.ts";

const slow: ReadonlySet<string> = new Set([
  "frame: a list of writers for each page",
  "frame: as many writers as an entry can have",
  "run: an undo of 2,034 objects",
  "run: an undo of 2,035 objects",
  "run: an undo of as many parts as fit",
  "changes: each page of a long answer out of turn",
  "one client with more settled numbers than a group has edits",
  "as many items as an input can have",
  "as many entries as a load can have",
  "settled numbers of one client on two pages",
  "settled numbers of a client above floor 1 on two pages",
  "a view that no core can give in one page",
  "deleted ids on two pages",
]);

const cases = Object.keys(fixedCases);

const seeds = range(3341, isWide ? 3370 : 3349);

test.for(seeds)("the fixture and the model agree in seed %d", (seed) => {
  expect(compare(() => openCore(), generate(seed, 60))).toBeNull();
});

test.for(cases.filter((name) => isWide || !slow.has(name)))(
  "the fixture and the model agree: %s",
  (name) => {
    expect(compare(() => openCore(), fixedCases[name] ?? [])).toBeNull();
  },
);

test("each slow case exists", () => {
  expect([...slow].filter((name) => !cases.includes(name))).toEqual([]);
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
