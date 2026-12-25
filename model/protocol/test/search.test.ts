import { expect, test } from "vite-plus/test";

import { caseOf, differenceOf } from "../case.ts";
import type { Expected } from "../case.ts";
import { pack, Register, unpack } from "../register.ts";
import { endless, replay, search, stuck } from "../search.ts";
import type { Model } from "../search.ts";

const walk = (
  arrows: Readonly<Record<number, ReadonlyArray<number>>>,
  { bad = [], ends = [] }: { bad?: ReadonlyArray<number>; ends?: ReadonlyArray<number> } = {},
): Model<number> => ({
  start: 0,
  steps: (from) => (arrows[from] ?? []).map((to) => ({ name: `to ${to}`, next: to })),
  broken: (state) => (bad.includes(state) ? [`${state} is bad`] : []),
  isDone: (state) => ends.includes(state),
  openBook: () => ({ write: String, read: Number }),
});

const diamond = { 0: [1, 2], 1: [3], 2: [3], 3: [4] };

test("it counts each state once, and each step and each rest", () => {
  expect(search(walk(diamond, { ends: [4] }))).toEqual({
    tag: "holds",
    states: 5,
    steps: 6,
    depth: 3,
  });
});

test("it finds the shortest story", () => {
  const model = walk({ 0: [1, 5], 1: [2], 2: [9], 5: [9] }, { bad: [9], ends: [9] });

  expect(search(model)).toEqual({
    tag: "breaks",
    promises: ["9 is bad"],
    story: ["to 5", "to 9"],
  });
});

test("it finds a bad start, and an end where somebody still waits", () => {
  expect(search(walk({}, { bad: [0], ends: [0] }))).toMatchObject({ story: [] });

  expect(search(walk(diamond))).toEqual({
    tag: "breaks",
    promises: [stuck],
    story: ["to 1", "to 3", "to 4"],
  });
});

test("it finds a circle only when a story must end", () => {
  const model = walk({ 0: [1], 1: [2, 4], 2: [3], 3: [1] }, { ends: [4] });

  expect(search(model)).toMatchObject({ tag: "holds", states: 5 });

  expect(search(model, { mustEnd: true })).toEqual({
    tag: "breaks",
    promises: [endless],
    story: ["to 1", "to 2", "to 3", "to 1"],
  });

  const circle = ["to 1", "to 2", "to 3", "to 1"];

  expect(replay(model, circle)).toEqual({ tag: "kept" });

  expect(replay(model, circle, { mustEnd: true })).toEqual({
    tag: "breaks",
    promises: [endless],
    after: 4,
  });

  expect(replay(model, circle.slice(0, 3), { mustEnd: true })).toEqual({ tag: "kept" });

  expect(search(walk(diamond, { ends: [4] }), { mustEnd: true }).tag).toBe("holds");
  expect(search(walk({ 0: [0] }), { mustEnd: true })).toMatchObject({ story: ["to 0"] });
});

test("too many states are no result", () => {
  const model: Model<number> = {
    ...walk({}),
    steps: (from) => [{ name: "on", next: from + 1 }],
  };

  expect(search(model, { maxStates: 100 })).toEqual({ tag: "unfinished", states: 101 });
});

test("a story is played to the broken promise, to a step that is not there, or to its end", () => {
  const model = walk(diamond, { bad: [3], ends: [4] });

  expect(replay(model, ["to 1", "to 3", "to 4"])).toEqual({
    tag: "breaks",
    promises: ["3 is bad"],
    after: 2,
  });

  expect(replay(model, ["to 1", "to 2"])).toEqual({ tag: "impossible", step: "to 2" });
  expect(replay(model, ["to 1"])).toEqual({ tag: "kept" });
  expect(replay(walk(diamond), ["to 1", "to 3", "to 4"])).toMatchObject({ promises: [stuck] });
  expect(() => replay(walk({ 0: [1, 1] }), ["to 1"])).toThrow('two steps have the name "to 1"');
});

test("equal values have one number, and a key gives every number back", () => {
  const register = new Register<{ a: number }>();
  const first = register.numberOf({ a: 1 });

  expect(register.numberOf({ a: 1 })).toBe(first);
  expect(register.numberOf({ a: 2 })).not.toBe(first);
  expect(register.valueOf(first)).toEqual({ a: 1 });

  const numbers = [0, 65_535, 65_536, 4_294_967_295];
  const key = pack(...numbers);

  expect(numbers.map((_, at) => unpack(key, at))).toEqual(numbers);
});

test("every wrong result is a difference", () => {
  const good = walk(diamond, { ends: [4] });
  const bad = walk(diamond, { bad: [3], ends: [4] });

  const judge = (model: Model<number>, expected: Expected) => {
    const each = caseOf({ name: "a walk", model, guarded: good, expected });

    return differenceOf(each, each.run());
  };

  const story = ["to 1", "to 3"];

  expect(judge(good, { tag: "holds", states: 5, steps: 6 })).toBeNull();
  expect(judge(good, { tag: "holds", states: 5, steps: 7 })).toContain("not 5 and 7");
  expect(judge(good, { tag: "holds", states: 4, steps: 6 })).toContain("not 4 and 6");
  expect(judge(good, { tag: "breaks", promise: "3 is bad", story })).toContain("had to break");
  expect(judge(bad, { tag: "breaks", promise: "3 is bad", story })).toBeNull();
  expect(judge(bad, { tag: "breaks", promise: "4 is bad", story })).toContain('not "4 is bad"');
  expect(judge(bad, { tag: "breaks", promise: "3 is bad", story: ["to 3"] })).toContain("after 1");
  expect(judge(bad, { tag: "holds", states: 5, steps: 6 })).toContain("3 is bad");

  const each = caseOf({
    name: "a walk",
    model: good,
    guarded: good,
    expected: { tag: "holds", states: 5, steps: 6 },
  });

  expect(differenceOf(each, { tag: "unfinished", states: 9 })).toContain("not finished");
});
