import { expect, test } from "vite-plus/test";

import { inkOf } from "../src/ink.ts";
import { sketch } from "../src/sketch.ts";

test("only bounded, visible two-point lines can become website ink", () => {
  const line = { points: [-64, 0, 64, 1], color: "red" };
  expect(inkOf(line)).toEqual({ d: "M-64 0L64 1", x: 0, y: 0, width: 2, color: "red" });

  for (const points of [
    [-65, 0, 1, 2],
    [1, 0, 65, 2],
    [1, 0.5, 1, 2],
    [1, 0, 1, Infinity],
    [1, Number.NaN, 1, 2],
    [1, 0, 1, 0],
    [1, 2, 3],
    [1, 2, 3, 4, 5],
  ]) {
    expect(() => inkOf({ ...line, points })).toThrow();
  }

  for (const input of [
    { points: line.points },
    { ...line, color: "blue" },
    { ...line, d: "M0 0L9 9" },
    { ...line, x: 1000 },
    { ...line, width: 0 },
  ]) {
    expect(() => inkOf(input)).toThrow();
  }
});

test("each artist varies the geometry and replays it from the seed", () => {
  const seen = new Set<string>();

  for (const artist of ["Pip", "Moss", "Orbit"] as const) {
    for (let seed = 0; seed < 64; seed++) {
      const work = sketch(artist, seed);
      expect(work).toEqual(sketch(artist, seed));
      expect(work.length).toBeGreaterThan(0);
      expect(work.length).toBeLessThanOrEqual(40);
      expect(new Set(work.map(({ color }) => color))).toEqual(new Set(["red", "white"]));
      expect(work.every(({ d }) => /^M-?\d+ -?\d+L-?\d+ -?\d+$/u.test(d))).toBe(true);
      seen.add(work.map(({ d }) => d).join(""));
    }
  }

  expect(seen.size).toBe(192);

  for (const seed of [-1, 0.1, Number.NaN, 2 ** 32]) {
    expect(() => sketch("Pip", seed)).toThrow();
  }
});
