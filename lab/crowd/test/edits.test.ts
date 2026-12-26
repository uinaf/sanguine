import { expect, test } from "vite-plus/test";

import { editsOf } from "../src/edits.ts";
import { goal } from "../src/load.ts";

const all = [
  ...Array.from({ length: goal.people }, (_, at) => editsOf(goal, "person", at)),
  ...Array.from({ length: goal.agents }, (_, at) => editsOf(goal, "agent", at)),
];

const agentEdits = all.slice(goal.people).flat();

test("the list has the load of the goal", () => {
  const sizes = agentEdits.map(({ cards }) => cards.length);
  const average = sizes.reduce((sum, size) => sum + size, 0) / sizes.length;

  expect(all.slice(0, goal.people).flat().length / goal.seconds).toBeCloseTo(38, 0);
  expect(agentEdits.length / goal.seconds).toBeCloseTo(44, 0);
  expect([Math.min(...sizes), Math.max(...sizes)]).toEqual([20, 80]);
  expect(Math.abs(average - 50)).toBeLessThan(1);
});

test("no two edits have the same mark, and each has its cards once", () => {
  const marks = all.flat().map(({ mark }) => mark);

  expect(new Set(marks).size).toBe(marks.length);
  expect(agentEdits.every(({ cards }) => new Set(cards).size === cards.length)).toBe(true);
});

test("the seed alone decides the list", () => {
  expect(editsOf({ ...goal }, "agent", 3)).toEqual(editsOf(goal, "agent", 3));
  expect(editsOf({ ...goal, seed: 43 }, "agent", 3)).not.toEqual(editsOf(goal, "agent", 3));
});
