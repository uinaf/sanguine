import { expect, test } from "vite-plus/test";

import { inkOf } from "../src/ink.ts";

const path = (points: Array<number>, ends = "open") => inkOf({ points, ends, color: "white" }).d;

test("two points make a straight line, open or closed", () => {
  expect(path([-64, 0, 64, 1])).toBe("M-64 0L64 1");
  expect(path([-64, 0, 64, 1], "closed")).toBe("M-64 0L64 1");
});

test("a turn sharper than 100 degrees stays pointed", () => {
  expect(path([0, 0, 20, 5, 0, 10])).toBe("M0 0C0 0 20 5 20 5C20 5 0 10 0 10");
});

test("a gentle turn leaves its point along the direction between both neighbors", () => {
  expect(path([-30, 30, 0, 0, 30, 30])).toBe("M-30 30C-30 30 -14.1 0 0 0C14.1 0 30 30 30 30");
});

test("a repeated first point closes the outline once", () => {
  const corners = [0, -20, 20, 0, 0, 20, -20, 0];
  expect(path([...corners, 0, -20])).toBe(path(corners, "closed"));
});

test("three points that return to the start make one straight line", () => {
  expect(path([0, 0, 0, 30, 0, 0], "closed")).toBe("M0 0L0 30");
  expect(path([0, 0, 0, 30, 0, 0])).toBe("M0 0L0 30");
});

test("three different points still close to a triangle", () => {
  const corners = [0, 0, 20, 0, 0, 20];
  expect(path(corners, "closed")).toBe(path([...corners, 0, 0]));
  expect(path(corners, "closed").match(/C/gu)).toHaveLength(3);
});

test("round corners at the edge keep their handles inside the drawing area", () => {
  const numbers = path([-64, 0, 0, -64, 64, 0, 0, 64], "closed").match(/-?[\d.]+/gu) ?? [];
  expect(numbers).toHaveLength(26);
  expect(
    path([20, -40, 64, -10, 64, 10, 20, 40])
      .match(/-?[\d.]+/gu)
      ?.map(Number),
  ).toSatisfy((all: Array<number>) => all.every((n) => Math.abs(n) <= 64));
});
