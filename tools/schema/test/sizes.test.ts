import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  decodeEntry,
  encodeEntry,
  itemsInEntry,
  type Entry,
  maxSize,
  maxItems,
  type StoredChange,
  type Value,
} from "../../../proto/gen/v1.ts";
import {
  changesOf,
  deletion,
  entrySize,
  fill,
  fullObjects,
  largestEntry,
  longAuthor,
  mostWriters,
} from "./entries.ts";
import { below, pick, seeded, type Random } from "./random.ts";
import { times } from "./shapes.ts";
import { longPlace, longPoint } from "./tree.ts";

const longest = (random: Random, limit: number): string =>
  "x".repeat(random() < 0.8 ? limit : 1 + below(random, limit));

const value = (random: Random): Value =>
  pick<Value>(random, [
    { kind: { case: "nothing", value: {} } },
    { kind: { case: "flag", value: true } },
    { kind: { case: "whole", value: -Number.MAX_SAFE_INTEGER } },
    {
      kind: {
        case: "text",
        value: "x".repeat(pick(random, [0, 1, 127, 128, 16_383, 16_384, 65_536])),
      },
    },
    {
      kind: { case: "data", value: new Uint8Array(pick(random, [0, 1, 127, 128, 16_384, 65_536])) },
    },
  ]);

const change = (random: Random, writer: () => number): StoredChange => {
  const objectId = longest(random, 64);
  const place = longPlace;
  const point = longPoint;
  const { order } = place;

  const fields = Array.from({ length: below(random, 4) }, () => ({
    name: longest(random, 64),
    value: value(random),
  }));

  return pick<() => StoredChange>(random, [
    () => ({
      kind: {
        case: "created",
        value: { objectId, type: longest(random, 64), fields, place, point },
      },
    }),
    () => ({
      kind: {
        case: "deleted",
        value: {
          object: {
            id: objectId,
            type: longest(random, 64),
            fields: fields.map((field) => ({ ...field, writer: writer() })),
            place,
            placeWriter: writer(),
            point,
            pointWriter: writer(),
          },
          ancestors: times(below(random, 64), { id: "x".repeat(64), point }),
        },
      },
    }),
    () => ({
      kind: {
        case: "fieldSet",
        value: {
          objectId,
          field: { name: longest(random, 64), value: value(random) },
          replaced: value(random),
          replacedWriter: writer(),
        },
      },
    }),
    () => ({
      kind: {
        case: "pointSet",
        value: { objectId, point, replaced: point, replacedWriter: writer() },
      },
    }),
    () => ({
      kind: {
        case: "orderSet",
        value: { objectId, order, replaced: order, replacedWriter: writer() },
      },
    }),
    () => ({
      kind: {
        case: "moved",
        value: {
          ...{ objectId, place, point, replacedPlace: place, replacedPoint: point },
          ...{ replacedPlaceWriter: writer(), replacedPointWriter: writer() },
        },
      },
    }),
  ])();
};

test("one full object always fits in an entry, twice", () => {
  assert.ok(maxSize.entry >= 1024 + 2 * maxSize.canvasObject);
});

test("an entry of the largest size can be encoded", () => {
  const entry = largestEntry();
  assert.equal(entrySize(entry), maxSize.entry);

  const written = encodeEntry(entry);
  assert.ok(written.ok, written.ok ? "" : `${written.refusal.reason} ${written.refusal.field}`);
});

test("an entry with the most different writers can be saved", () => {
  const entry = mostWriters();
  assert.ok(entrySize(entry) + 257 > maxSize.entry, "one more change would fit");
  assert.ok(itemsInEntry(entry) <= maxItems.entry);

  const written = encodeEntry(entry);
  assert.ok(written.ok, written.ok ? "" : `${written.refusal.reason} ${written.refusal.field}`);
  assert.ok(written.bytes.length <= entrySize(entry));
  assert.ok(decodeEntry(written.bytes).ok);
});

test("a new encoded entry is never longer than its size", () => {
  const random = seeded(25);
  let closest = 0;

  for (let round = 0; round < 3000; round += 1) {
    const writers = [longAuthor(0)];

    const changes = Array.from({ length: 1 + below(random, 6) }, () =>
      change(random, () => writers.push(longAuthor(writers.length))),
    );

    const entry: Entry = {
      format: 0xff_ff_ff_ff,
      writers,
      savedAt: Number.MAX_SAFE_INTEGER,
      kind: {
        case: "edit",
        value: {
          clientId: longest(random, 64),
          number: Number.MAX_SAFE_INTEGER,
          digest: new Uint8Array(32),
          oldestOpenEdit: Number.MAX_SAFE_INTEGER,
          changes,
        },
      },
    };

    const result = encodeEntry(entry);
    assert.ok(result.ok);
    closest = Math.max(closest, result.bytes.length / entrySize(entry));
    assert.ok(
      result.bytes.length <= entrySize(entry),
      `round ${round}: ${result.bytes.length} bytes, size ${entrySize(entry)}`,
    );
  }

  assert.ok(closest > 0.9, `the longest entry reached only ${closest} of its size`);
});

for (const [what, value, count] of fullObjects) {
  test(`an object with ${what} can be deleted`, () => {
    const entry = deletion(fill(value));
    const [change] = changesOf(entry);
    assert.ok(change?.kind.case === "deleted");
    assert.equal(change.kind.value.object.fields.length, count);

    const written = encodeEntry(entry);
    assert.ok(written.ok, written.ok ? "" : `${written.refusal.reason} ${written.refusal.field}`);
    assert.ok(written.bytes.length <= entrySize(entry));
    assert.ok(decodeEntry(written.bytes).ok);
  });
}
