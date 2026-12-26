import { expect, test } from "vite-plus/test";

import { editsOf, planOf } from "../src/edits.ts";
import { goal, wantedOf } from "../src/load.ts";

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

test.for<[number, number, number]>([
  [60, 2280, 2640],
  [120, 4560, 5280],
  [600, 22_800, 26_400],
  [7, 266, 308],
])("in %i seconds the people make %i edits and the agents %i", ([seconds, people, agents]) => {
  const plan = { ...goal, seconds };
  const edits = [...planOf(plan).values()];
  const of = (kind: string) => edits.filter((each) => each.kind === kind);

  expect([of("person").length, of("agent").length]).toEqual([people, agents]);
  expect(wantedOf(plan)).toEqual({ people, agents });
});

test("nobody has over one edit more than somebody else, and all are in time and spread out", () => {
  const plan = { ...goal, seconds: 60 };
  const edits = [...planOf(plan).values()];

  for (const kind of ["person", "agent"]) {
    const mine = edits.filter((each) => each.kind === kind);
    const counts = [...Map.groupBy(mine, ({ author }) => author).values()].map((all) => all.length);
    const tens = Map.groupBy(mine, ({ at }) => Math.floor(at / 10_000));

    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect([...tens.keys()].toSorted((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);

    for (const { length } of tens.values()) {
      expect(Math.abs(length - mine.length / 6)).toBeLessThan(mine.length / 6 / 10);
    }
  }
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
