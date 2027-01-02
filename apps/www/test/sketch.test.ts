import { expect, test } from "vite-plus/test";

import { heart, wings } from "../src/art.ts";
import { boxOfInk } from "../worker/marks-page.ts";
import { findSpace, paperSize, placeStroke, readStroke } from "../worker/sketch.ts";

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

test("a stroke that leaves the paper of the model stays in its square", () => {
  const stroke = readStroke(`white open -${paperSize / 5},0 ${paperSize * 1.2},${paperSize}`);
  const space = { x: 100, y: 100, width: 50, height: 50 };
  const { way } = placeStroke(stroke ?? expect.fail("no stroke"), space);

  expect([way[0], way.at(-1)]).toEqual([
    [100, 100],
    [150, 150],
  ]);
});

test("an agent takes the free part of what the person sees", () => {
  const view = { x: 0, y: 0, width: 1000, height: 500 };
  const left = boxOfInk({ d: "M0 0L700 500", x: 0, y: 0, width: 4, color: "white" });
  const { x, y, width } = findSpace(view, [left], () => 0);

  expect(x).toBeGreaterThanOrEqual(700);
  expect([x + width, y + width].map((end, at) => end <= [1000, 500][at]!)).toEqual([true, true]);
});

test.each([
  ["a laptop", { x: -720, y: -400, width: 1440, height: 800 }],
  ["a phone", { x: -400, y: -560, width: 800, height: 1120 }],
])(
  "twelve pictures on %s never lie on each other or on the heart, and eight are in view",
  (_, view) => {
    const taken: Array<ReturnType<typeof findSpace>> = [];
    const art = [...heart, ...wings].map(boxOfInk);

    for (let picture = 0; picture < 12; picture += 1) {
      const random = () => (picture * 0.37) % 1;
      const box = findSpace(view, [...art, ...taken], random);

      for (const other of [...art, ...taken]) {
        const isApart =
          box.x + box.width <= other.x ||
          other.x + other.width <= box.x ||
          box.y + box.height <= other.y ||
          other.y + other.height <= box.y;

        expect(isApart, `picture ${picture + 1}`).toBe(true);
      }

      taken.push(box);
    }

    const inView = taken.filter(
      ({ x, y, width, height }) =>
        x >= view.x &&
        y >= view.y &&
        x + width <= view.x + view.width &&
        y + height <= view.y + view.height,
    );

    expect(inView.length).toBeGreaterThanOrEqual(8);
  },
);

test("on a crowded drawing an agent goes to its edge, and not over what is there", () => {
  const view = { x: 0, y: 0, width: 400, height: 800 };

  const crowd = Array.from({ length: 3969 }, (_, at) => ({
    ...{ x: -3150 + (at % 63) * 100, y: -3150 + Math.floor(at / 63) * 100 },
    ...{ width: 90, height: 90 },
  }));

  const { x, y, width } = findSpace(view, crowd, () => 0.5);

  expect(x + width <= -3150 || x >= 3140 || y + width <= -3150 || y >= 3140).toBe(true);
  expect(Math.max(Math.abs(x), Math.abs(y)), "and right beside it").toBeLessThan(3150 + 2 * width);
});
