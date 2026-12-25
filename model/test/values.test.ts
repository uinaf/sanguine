import { expect, test } from "vite-plus/test";

import { openCore } from "./fixture-core.ts";
import { compare } from "../src/compare.ts";
import { generate } from "../src/generate.ts";
import { decodeCoreOutput } from "../src/messages.ts";
import { findDifference, locate, same } from "../src/values.ts";
import type { Part } from "../src/values.ts";
import { lossesOf, mistakeOf, placesOf } from "./fields.ts";
import { changeAt, parse, write } from "./tree.ts";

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

test("both ways to compare agree on each changed field of real answers", () => {
  const outputs: Array<Uint8Array> = [];

  compare(
    () => {
      const core = openCore();

      return {
        step: (input) => {
          const output = core.step(input);
          outputs.push(output);

          return output;
        },
      };
    },
    generate(3149, 15),
  );

  const changes = placesOf("CoreOutput").flatMap((place) =>
    [...lossesOf(place).map(({ change }) => change), mistakeOf(place)].map((change) => ({
      path: place.path,
      change,
    })),
  );

  const seen = { equal: 0, different: 0 };

  for (const output of outputs) {
    const nodes = parse(output, "CoreOutput");
    const model = decodeCoreOutput(output);

    for (const { path, change } of changes) {
      const core = decodeCoreOutput(write(changeAt(nodes, path, change)));
      const found = locate(model, core);

      expect(same(model, core)).toBe(found === null);
      seen[found ? "different" : "equal"] += 1;
    }
  }

  expect(seen.equal).toBeGreaterThan(1000);
  expect(seen.different).toBeGreaterThan(1000);
});
