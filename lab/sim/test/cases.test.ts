import { expect, test } from "vite-plus/test";

import { findGaps, longRun } from "../src/cases.ts";
import { play } from "../src/play.ts";
import { module } from "./run.ts";

const { counts } = await play({ module }, { from: 1, stories: 1000, servers: 1 });

test("the stories reach every case that can occur", () => {
  expect(findGaps(counts, 1000)).toEqual([]);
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
