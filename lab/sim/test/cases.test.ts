import { expect, test } from "vite-plus/test";

import { findGaps, longRun, requiredCases } from "../src/cases.ts";

test("hosted verification requires the same cases as all 1500 stories together", () => {
  const required = requiredCases(1500);
  expect(required.map((name) => `never occurred: ${name}`)).toEqual(findGaps(new Map(), 1500));
  expect(required).toContain("refused trapped");
  expect(required).not.toContain("answer late: fenced");
  expect(findGaps(new Map(), 500, true)).toEqual([]);
  expect(findGaps(new Map([["refused canvasFull", 2]]), 500, true)).toEqual([
    "occurred 2 times: refused canvasFull. The list says that it cannot, because a story has five cards. The tests of the core fill a canvas",
  ]);
});

const counts = new Map(
  findGaps(new Map(), longRun).map((gap) => [gap.replace("never occurred: ", ""), 1]),
);

test("a run in which every case occurs has no gap", () => {
  expect(findGaps(counts, longRun)).toEqual([]);
});

test("a case that stays away is named", () => {
  const less = new Map(counts);

  less.delete("page: after a write while it starts over that removes an edit");
  less.delete("refused trapped");

  expect(findGaps(less, 1000)).toEqual([
    "never occurred: refused trapped",
    "never occurred: page: after a write while it starts over that removes an edit",
  ]);
});

test("a rare case must occur in a long run only", () => {
  const less = new Map(counts).set("answer late: fenced", 0);

  expect(findGaps(less, longRun - 1)).toEqual([]);
  expect(findGaps(less, longRun)).toContain("never occurred: answer late: fenced");
});

test("a case that the list calls impossible is named when it occurs", () => {
  expect(findGaps(new Map(counts).set("refused canvasFull", 2), 1000)).toEqual([
    "occurred 2 times: refused canvasFull. The list says that it cannot, because a story has five cards. The tests of the core fill a canvas",
  ]);
});
