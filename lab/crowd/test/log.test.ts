import { expect, test } from "vite-plus/test";

import { differsAt, matchesPlan, type Stored } from "../src/log.ts";

const ids = ["card-a", "card-b", "card-c"];
const wanted = { mark: 7, at: 0, cards: [0, 1], y: 500 };

const stored = (more: Partial<Stored>): Stored => ({
  mark: 7,
  position: 10,
  moves: [
    { id: "card-a", x: 7, y: 500 },
    { id: "card-b", x: 7, y: 500 },
  ],
  ...more,
});

test("the planned edit is found when every card is there once at the planned place", () => {
  expect(matchesPlan(stored({}), wanted, ids)).toBe(true);
});

test.for<[string, Stored]>([
  [
    "a card at another y",
    stored({
      moves: [
        { id: "card-a", x: 7, y: 500 },
        { id: "card-b", x: 7, y: 501 },
      ],
    }),
  ],
  [
    "a card at another mark",
    stored({
      moves: [
        { id: "card-a", x: 7, y: 500 },
        { id: "card-b", x: 8, y: 500 },
      ],
    }),
  ],
  [
    "the same card twice instead of another",
    stored({
      moves: [
        { id: "card-a", x: 7, y: 500 },
        { id: "card-a", x: 7, y: 500 },
      ],
    }),
  ],
  [
    "a card that the plan did not move",
    stored({
      moves: [
        { id: "card-a", x: 7, y: 500 },
        { id: "card-c", x: 7, y: 500 },
      ],
    }),
  ],
  ["a card less", stored({ moves: [{ id: "card-a", x: 7, y: 500 }] })],
])("the edit with %s is not the planned one", ([, wrong]) => {
  expect(matchesPlan(wrong, wanted, ids)).toBe(false);
});

test("an edit that is not in the plan is not planned", () => {
  expect(matchesPlan(stored({}), undefined, ids)).toBe(false);
});

test.for<[string, ReadonlyArray<string>, ReadonlyArray<string>, number]>([
  ["equal lists", ["a", "b"], ["a", "b"], 0],
  ["a changed entry", ["a", "x", "c"], ["a", "b", "c"], 2],
  ["an extra entry in the log", ["a", "b"], ["a", "b", "c"], 0],
  ["an entry missing from the log", ["a", "b", "c"], ["a", "b"], 0],
])("differences: %s", ([, one, other, at]) => {
  expect(differsAt(one, other)).toBe(at);
});
