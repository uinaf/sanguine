import type { WrittenObject } from "@sanguine.build/core";
import type { Change } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { apply, type Canvas, compare } from "../canvas.ts";

const whole = (value: number) => ({ kind: { case: "whole", value } }) as const;

const card = (id: string, ...names: Array<string>): WrittenObject => ({
  id,
  type: "card",
  ...{ place: { parentId: "", order: Uint8Array.of(0x80) }, placeWriter: { id: "ann" } },
  ...{ point: { x: 1, y: 2 }, pointWriter: { id: "ann" } },
  fields: names.map((name) => ({ name, value: whole(1), writer: { id: "ann" } })),
});

const create = ({ id, ...rest }: WrittenObject): Change => ({
  kind: { case: "create", value: { objectId: id, ...rest } },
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

const ann = { id: "ann" };
const places = 'in "" at 80 by ann, 1 2 by ann';

test("the same canvas in byte order is right", () => {
  expect(compare(canvas, [a, z, face])).toBeUndefined();
});

test.each([
  ["an object twice", [a, a, z, face], `object 2 of 4: card a ${places}: x 1 by ann, y 1 by ann`],
  ["the last object twice", [a, z, face, face], `object 4 of 4: card 😀 ${places}: `],
  [
    "a field twice",
    [card("a", "x", "x", "y"), z, face],
    `object 1 of 3: card a ${places}: x 1 by ann, x 1 by ann, y 1 by ann`,
  ],
  [
    "fields in another order",
    [card("a", "y", "x"), z, face],
    `object 1 of 3: card a ${places}: y 1 by ann, x 1 by ann`,
  ],
  ["objects in the order of JavaScript", [a, face, z], `object 2 of 3: card 😀 ${places}: `],
  ["an object too few", [a, z], "object 3 of 2: nothing"],
  ["another writer", [byBob, z, face], `object 1 of 3: card a ${places}: x 1 by ann, y 1 by bob`],
  [
    "another parent",
    [{ ...a, place: { ...a.place, parentId: "z" } }, z, face],
    `object 1 of 3: card a in "z" at 80 by ann, 1 2 by ann: x 1 by ann, y 1 by ann`,
  ],
  [
    "another point",
    [{ ...a, point: { x: 1, y: 3 } }, z, face],
    `object 1 of 3: card a in "" at 80 by ann, 1 3 by ann: x 1 by ann, y 1 by ann`,
  ],
])("%s is wrong", (_, objects, got) => {
  expect(compare(canvas, objects)?.got).toBe(got);
});

test("a point, an order key and a move change what they name", () => {
  const moving: Canvas = new Map();
  const place = { parentId: "z", order: Uint8Array.of(1) };

  apply(moving, create(card("a")), "bob");
  apply(
    moving,
    { kind: { case: "move", value: { objectId: "a", place, point: { x: 5, y: 6 } } } },
    "bob",
  );
  apply(
    moving,
    { kind: { case: "setOrder", value: { objectId: "a", from: place, order: Uint8Array.of(2) } } },
    "ann",
  );
  expect(compare(moving, [])?.expected).toBe(
    `object 1 of 1: card a in "z" at 02 by ann, 5 6 by bob: `,
  );
  apply(
    moving,
    { kind: { case: "setPoint", value: { objectId: "a", from: place, point: { x: 7, y: 8 } } } },
    "ann",
  );
  expect(
    compare(moving, [
      {
        ...card("a"),
        place: { parentId: "z", order: Uint8Array.of(2) },
        placeWriter: ann,
        point: { x: 7, y: 8 },
      },
    ]),
  ).toBeUndefined();
});
