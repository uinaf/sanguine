import type { WrittenObject } from "@sanguine.build/core";
import type { Change } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { apply, type Canvas, compare } from "../canvas.ts";

const whole = (value: number) => ({ kind: { case: "whole", value } }) as const;

const card = (id: string, ...names: Array<string>): WrittenObject => ({
  id,
  type: "card",
  fields: names.map((name) => ({ name, value: whole(1), writer: { id: "ann" } })),
  ...{ place: { parentId: "", order: Uint8Array.of(128) }, placeWriter: { id: "ann" } },
  ...{ point: { x: 1, y: 2 }, pointWriter: { id: "ann" } },
});

const create = ({ id, type, fields, place, point }: WrittenObject): Change => ({
  seenUpTo: 0,
  kind: { case: "create", value: { objectId: id, type, fields, place, point } },
});

const canvas: Canvas = new Map();

for (const object of [card("ｚ"), card("a", "y", "x"), card("😀")]) {
  apply(canvas, create(object), "ann");
}

const [a, z, face] = [card("a", "x", "y"), card("ｚ"), card("😀")];

const byBob: WrittenObject = {
  ...a,
  fields: a.fields.map((field) =>
    field.name === "y" ? { ...field, writer: { id: "bob" } } : field,
  ),
};

test("the same canvas in byte order is right", () => {
  expect(compare(canvas, [a, z, face])).toBeUndefined();
});

test.each([
  [
    "an object twice",
    [a, a, z, face],
    "object 2 of 4: card a at 1 2 by ann: x 1 by ann, y 1 by ann",
  ],
  ["the last object twice", [a, z, face, face], "object 4 of 4: card 😀 at 1 2 by ann: "],
  [
    "a field twice",
    [card("a", "x", "x", "y"), z, face],
    "object 1 of 3: card a at 1 2 by ann: x 1 by ann, x 1 by ann, y 1 by ann",
  ],
  [
    "fields in another order",
    [card("a", "y", "x"), z, face],
    "object 1 of 3: card a at 1 2 by ann: y 1 by ann, x 1 by ann",
  ],
  ["objects in the order of JavaScript", [a, face, z], "object 2 of 3: card 😀 at 1 2 by ann: "],
  ["an object too few", [a, z], "object 3 of 2: nothing"],
  [
    "another point",
    [{ ...a, point: { x: 1, y: 3 } }, z, face],
    "object 1 of 3: card a at 1 3 by ann: x 1 by ann, y 1 by ann",
  ],
  [
    "another writer",
    [byBob, z, face],
    "object 1 of 3: card a at 1 2 by ann: x 1 by ann, y 1 by bob",
  ],
])("%s is wrong", (_, objects, got) => {
  expect(compare(canvas, objects)?.got).toBe(got);
});
