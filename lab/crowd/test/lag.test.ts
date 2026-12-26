import { expect, test } from "vite-plus/test";

import { lagsOf } from "../src/lag.ts";
import type { Made } from "../src/load.ts";

const savedAt = [0, 1000, 2000, 3000];

const stored = [
  { mark: 1, position: 1 },
  { mark: 2, position: 2 },
  { mark: 3, position: 3 },
];

const arrived = (mark: number, at: number, end = "saved"): Made => ({
  ...{ mark, cards: 1, who: "person", at: at - 5, ms: 5, end, sentMs: 0 },
});

const answers = [arrived(1, 1020), arrived(2, 2020), arrived(3, 3020)];

const lagAt = (
  now: number,
  applied: number,
  { made = answers, saved = savedAt, received = applied } = {},
) => {
  const [lag] = lagsOf(
    made,
    stored,
    [{ at: [now], who: [{ name: "viewer 0", applied: [applied], received: [received] }] }],
    saved,
  );

  return { ms: lag?.ms[0], entries: lag?.entries[0] };
};

test("a connection that applied everything has no lag", () => {
  expect(lagAt(3500, 3)).toEqual({ ms: { low: 0, high: 0 }, entries: { low: 0, high: 0 } });
});

test("a saved entry gives the greatest wait, the answer that showed it the least", () => {
  expect(lagAt(3500, 2)).toEqual({
    ms: { low: 480, high: 500 },
    entries: { low: 1, high: 1 },
  });
});

test("an entry saved but not shown by any answer yet is only an upper bound", () => {
  const late = [arrived(1, 4000), arrived(2, 4100), arrived(3, 4200)];

  expect(lagAt(3500, 2, { made: late })).toEqual({
    ms: { low: 0, high: 500 },
    entries: { low: 0, high: 1 },
  });
});

test("the committed head at a moment lies between the answers and saved_at", () => {
  const late = [arrived(1, 1500), arrived(2, 3000), arrived(3, 3500)];

  expect(lagAt(2500, 0, { made: late })).toEqual({
    ms: { low: 1000, high: 1500 },
    entries: { low: 1, high: 2 },
  });
});

test("an answer for a later entry shows the entries before it saved too", () => {
  const made = [arrived(1, 2600), arrived(2, 1500), arrived(3, 2600)];

  expect(lagAt(2500, 0, { made, saved: [0, 1000, 1200, 1300] })).toEqual({
    ms: { low: 1000, high: 1500 },
    entries: { low: 2, high: 3 },
  });
});

test("what a connection received but did not apply does not count as applied", () => {
  expect(lagAt(3500, 2, { received: 3 })).toEqual({
    ms: { low: 480, high: 500 },
    entries: { low: 1, high: 1 },
  });
});

test("two entries with the same saved_at keep their own place", () => {
  expect(
    lagAt(2500, 0, {
      saved: [0, 1000, 1000, 3000],
      made: [arrived(1, 1100), arrived(2, 1100), arrived(3, 3100)],
    }),
  ).toEqual({ ms: { low: 1400, high: 1500 }, entries: { low: 2, high: 2 } });
});

test("before anything is saved there is nothing to wait for", () => {
  expect(lagAt(500, 0)).toEqual({ ms: { low: 0, high: 0 }, entries: { low: 0, high: 0 } });
});

test("a refused edit does not show anything saved", () => {
  const refused = [arrived(1, 1020), arrived(2, 1000, "changed"), arrived(3, 3020)];

  expect(lagAt(1050, 0, { made: refused })).toEqual({
    ms: { low: 30, high: 50 },
    entries: { low: 1, high: 1 },
  });
});
