import { expect, test } from "vite-plus/test";

import { planOf } from "../src/edits.ts";
import { type Made, tiny } from "../src/load.ts";
import { waitsOf } from "../src/waits.ts";

const [first] = planOf(tiny).values();
const { mark, at } = first ?? { mark: 0, at: 0 };
const from = 5000;

const waited = (more: Partial<Made>) => {
  const made: Made = {
    ...{ mark, cards: 1, who: "timed", at: from + at + 30, end: "saved", ms: 100, sentMs: 40 },
    ...more,
  };

  const mine = waitsOf(tiny, from, [made]).find(({ planned }) => planned.mark === mark);

  return [mine?.whole, mine?.untilSent, mine?.untilSaved].map((ms) => Math.round(ms ?? -1));
};

test("a wait begins at the planned moment, and its two parts give the whole", () => {
  expect(waited({})).toEqual([130, 70, 60]);
});

test("a refused edit and one without an answer are never saved, but they were sent", () => {
  expect(waited({ end: "changed" })).toEqual([Infinity, 70, Infinity]);
  expect(waited({ end: "open", ms: null })).toEqual([Infinity, 70, Infinity]);
  expect(waited({ end: "open", ms: null, sentMs: null })).toEqual([Infinity, Infinity, Infinity]);
});

test("an edit that nobody made is in the list, and endless", () => {
  const all = waitsOf(tiny, from, []);

  expect(all).toHaveLength(planOf(tiny).size);
  expect(all.every(({ made, whole }) => made === undefined && whole === Infinity)).toBe(true);
});
