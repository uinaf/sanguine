import { expect, test } from "vite-plus/test";

import { findDifference, locate, same } from "../src/values.ts";
import type { Part } from "../src/values.ts";

const hole: Part = Object.assign([], { length: 1 });

const pairs: ReadonlyArray<readonly [string, Part, Part, boolean]> = [
  ["an absent field and an undefined one", { x: 1 }, { x: 1, y: undefined }, true],
  ["an absent field and null", { x: 1 }, { x: 1, y: null }, false],
  ["a field more", { x: 1 }, { x: 1, y: 0 }, false],
  ["fields in another order", { x: 1, y: 2 }, { y: 2, x: 1 }, true],
  ["a field with an inherited name", {}, { constructor: 1 }, false],
  ["an inherited value", { toString: Object.prototype.toString }, {}, false],
  ["items in another order", [1, 2], [2, 1], false],
  ["an item more", [1], [1, undefined], false],
  ["an empty slot and a value", hole, [1], false],
  ["an empty slot and undefined", hole, [undefined], true],
  ["an empty list and an empty record", [], {}, false],
  ["an empty list and no bytes", [], new Uint8Array(), false],
  ["equal bytes", new Uint8Array([1, 2]), new Uint8Array([1, 2]), true],
  ["another last byte", new Uint8Array([1, 2]), new Uint8Array([1, 3]), false],
  ["zero and minus zero", 0, -0, false],
  ["not a number, twice", Number.NaN, Number.NaN, true],
  ["a number and its text", 1, "1", false],
  ["a text in another normal form", "\u00E9", "e\u0301", false],
  ["a difference far inside", { a: [{ b: { c: 1 } }] }, { a: [{ b: { c: 2 } }] }, false],
];

test.for(pairs)("%s", ([, a, b, expected]) => {
  for (const [one, other] of [
    [a, b],
    [b, a],
  ]) {
    expect(same(one, other)).toBe(expected);
    expect(locate(one, other) === null).toBe(expected);
    expect(findDifference(one, other)).toEqual(locate(one, other));
  }
});
