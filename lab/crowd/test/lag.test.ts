import { expect, test } from "vite-plus/test";

import { lagsOf } from "../src/lag.ts";
import type { Made } from "../src/load.ts";

const saved = (mark: number, answeredAt: number): Made => ({
  ...{ mark, cards: 1, who: "person", at: answeredAt - 5, ms: 5, end: "saved", sentMs: 0 },
});

const made = [saved(1, 1000), saved(2, 2000), saved(3, 3000)];

const stored = [
  { mark: 1, position: 11 },
  { mark: 2, position: 12 },
  { mark: 3, position: 13 },
];

const lagAt = (at: number, position: number, all: ReadonlyArray<Made> = made) => {
  const [lag] = lagsOf(all, stored, [
    { at: [at], who: [{ name: "viewer 0", positions: [position] }] },
  ]);

  return [lag?.ms[0], lag?.entries[0]];
};

test.for<[string, number, number, [number, number]]>([
  ["has everything", 3500, 13, [0, 0]],
  ["misses the newest", 3500, 12, [500, 1]],
  ["misses two, and the older one counts", 3500, 11, [1500, 2]],
  ["has more than anybody heard of", 1500, 12, [0, 0]],
  ["misses what nobody knows to be saved yet", 1500, 11, [0, 0]],
])("somebody who %s", ([, at, position, lag]) => {
  expect(lagAt(at, position)).toEqual(lag);
});

test("an answer says that everything before it is saved, also when that answer came later", () => {
  expect(lagAt(2500, 10, [saved(1, 2900), saved(2, 2000)])).toEqual([500, 2]);
});

test("an edit that was refused moves nobody's end", () => {
  expect(lagAt(3500, 12, [saved(1, 1000), { ...saved(3, 3000), end: "changed" }])).toEqual([0, 0]);
});
