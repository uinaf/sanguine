import type { CanvasObject, Change } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { apply, type Canvas, compare } from "../canvas.ts";

const whole = (value: number) => ({ kind: { case: "whole", value } }) as const;

const card = (id: string, ...names: Array<string>): CanvasObject => ({
  id,
  type: "card",
  fields: names.map((name) => ({ name, value: whole(1), writer: { id: "ann" } })),
});

const create = ({ id, type, fields }: CanvasObject): Change => ({
  kind: { case: "create", value: { objectId: id, type, fields } },
});

const canvas: Canvas = new Map();

for (const object of [card("ｚ"), card("a", "y", "x"), card("😀")]) {
  apply(canvas, create(object));
}

const [a, z, face] = [card("a", "x", "y"), card("ｚ"), card("😀")];

test("the same canvas in byte order is right", () => {
  expect(compare(canvas, [a, z, face])).toBeUndefined();
});

test.each([
  ["an object twice", [a, a, z, face], "object 2 of 4: card a: x 1, y 1"],
  ["the last object twice", [a, z, face, face], "object 4 of 4: card 😀: "],
  ["a field twice", [card("a", "x", "x", "y"), z, face], "object 1 of 3: card a: x 1, x 1, y 1"],
  ["fields in another order", [card("a", "y", "x"), z, face], "object 1 of 3: card a: y 1, x 1"],
  ["objects in the order of JavaScript", [a, face, z], "object 2 of 3: card 😀: "],
  ["an object too few", [a, z], "object 3 of 2: nothing"],
])("%s is wrong", (_, objects, got) => {
  expect(compare(canvas, objects)?.got).toBe(got);
});
