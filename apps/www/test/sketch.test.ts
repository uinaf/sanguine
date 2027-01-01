import { expect, test } from "vite-plus/test";

import { boxOfInk } from "../worker/marks-page.ts";
import { findSpace, placeStroke, readStroke } from "../worker/sketch.ts";

test.each([
  ["white open 10,20 30,40", { color: "white", isClosed: false, count: 2 }],
  ["open red 10,20 30,40 50,10", { color: "red", isClosed: false, count: 3 }],
  ["white closed 0,0 100,0 100,100", { color: "white", isClosed: true, count: 3 }],
  ["white open 0,0 100,0 100,100 0,0", { color: "white", isClosed: true, count: 3 }],
  ["- red circle 200,200 50", { color: "red", isClosed: true, count: 8 }],
  ["white ENDS 1,1 1,1 9,9", { color: "white", isClosed: false, count: 2 }],
])("reads %s", (line, { count, ...expected }) => {
  const stroke = readStroke(line) ?? expect.fail("no stroke");

  expect(stroke).toMatchObject(expected);
  expect(stroke.points).toHaveLength(count);
});

test.each([
  "",
  "Here is a white cat with 2 ears:",
  "white open 10,20",
  "white open 5,5 5,5",
  "white open 10,20 99999,4",
  `white open ${"1,2 3,4 ".repeat(40)}`,
  "green open 1,2 3,4",
])("takes no stroke from %s", (line) => {
  expect(readStroke(line)).toBeUndefined();
});

test("the saved path and the way of the pen start and end at the same places", () => {
  const stroke = readStroke("white open 0,0 200,100 400,0") ?? expect.fail("no stroke");
  const { path, way } = placeStroke(stroke, { x: 1000, y: -500, width: 200, height: 200 });

  expect(path).toMatch(/^M1000 -500C.* 1200 -500$/u);
  expect([way[0], way.at(-1)]).toEqual([
    [1000, -500],
    [1200, -500],
  ]);
});

test("an agent takes the free part of what the person sees", () => {
  const view = { x: 0, y: 0, width: 1000, height: 500 };
  const left = boxOfInk({ d: "M0 0L700 500", x: 0, y: 0, width: 4, color: "white" });
  const { x, y, width } = findSpace(view, [left], () => 0);

  expect(x).toBeGreaterThanOrEqual(700);
  expect([x + width, y + width].map((end, at) => end <= [1000, 500][at]!)).toEqual([true, true]);
});
