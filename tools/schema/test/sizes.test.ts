import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import * as v1 from "../../../proto/gen/v1.ts";
import { readSchema } from "../src/model.ts";
import { below, pick, seeded, type Random } from "./random.ts";

const schema = readSchema(
  readFileSync(resolve(import.meta.dirname, "../../../proto/v1/sanguine.proto"), "utf8"),
);

const length = (text: string): number => new TextEncoder().encode(text).length;

const valueSize = ({ kind }: v1.Value): number => {
  if (kind.case === "text") return length(kind.value);

  return kind.case === "data" ? kind.value.length : 0;
};

const objectSize = (
  id: string,
  type: string,
  fields: readonly { readonly name: string; readonly value: v1.Value }[],
): number =>
  fields.reduce(
    (size, field) => size + 256 + length(field.name) + valueSize(field.value),
    256 + length(id) + length(type),
  );

const changeSize = ({ kind }: v1.StoredChange): number => {
  switch (kind.case) {
    case "created":
      return objectSize(kind.value.objectId, kind.value.type, kind.value.fields);
    case "deleted":
      return objectSize(kind.value.object.id, kind.value.object.type, kind.value.object.fields);
    case "fieldSet": {
      const { objectId, field, replaced } = kind.value;

      return (
        256 + length(objectId) + length(field.name) + valueSize(field.value) + valueSize(replaced)
      );
    }
    case "unknown":
      return 0;
  }
};

const entrySize = ({ changes }: v1.Entry): number =>
  changes.reduce((size, change) => size + changeSize(change), 1024);

const longest = (random: Random, limit: number): string =>
  "x".repeat(random() < 0.8 ? limit : 1 + below(random, limit));

const value = (random: Random): v1.Value =>
  pick<v1.Value>(random, [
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

const change = (random: Random): v1.StoredChange => {
  const writer = { id: longest(random, 128) };
  const objectId = longest(random, 64);
  const fields = Array.from({ length: below(random, 4) }, () => ({
    name: longest(random, 64),
    value: value(random),
  }));

  return pick<v1.StoredChange>(random, [
    { kind: { case: "created", value: { objectId, type: longest(random, 64), fields } } },
    {
      kind: {
        case: "deleted",
        value: {
          object: {
            id: objectId,
            type: longest(random, 64),
            fields: fields.map((field) => ({ ...field, writer })),
          },
        },
      },
    },
    {
      kind: {
        case: "fieldSet",
        value: {
          objectId,
          field: { name: longest(random, 64), value: value(random) },
          replaced: value(random),
          replacedWriter: writer,
        },
      },
    },
  ]);
};

test("one full object always fits in an entry, twice", () => {
  assert.ok(v1.maxSize.entry >= 1024 + 2 * v1.maxSize.canvasObject);
});

test("an entry of the largest size can be encoded", () => {
  const field = (length: number): v1.StoredChange => ({
    kind: {
      case: "fieldSet",
      value: {
        objectId: "o",
        field: { name: "n", value: { kind: { case: "text", value: "x".repeat(length) } } },
        replaced: { kind: { case: "nothing", value: {} } },
        replacedWriter: undefined,
      },
    },
  });
  const full = Array.from({ length: 15 }, () => field(65_536));
  const start = { ...deletion([]), changes: full };
  const last = v1.maxSize.entry - entrySize(start) - 258;
  const entry = { ...start, changes: [...full, field(last)] };
  assert.equal(entrySize(entry), v1.maxSize.entry);

  const written = v1.encodeEntry(entry);
  assert.ok(written.ok, written.ok ? "" : `${written.refusal.reason} ${written.refusal.field}`);
});

// The core refuses an edit with unknown parts, so a new entry has no unknown bytes.
test("an encoded entry is never longer than its size", () => {
  const random = seeded(25);
  let closest = 0;

  for (let round = 0; round < 3_000; round += 1) {
    const entry: v1.Entry = {
      format: 0xffff_ffff,
      author: { id: longest(random, 128) },
      clientId: longest(random, 64),
      editNumber: Number.MAX_SAFE_INTEGER,
      digest: new Uint8Array(32),
      changes: Array.from({ length: 1 + below(random, 6) }, () => change(random)),
    };
    const result = v1.encodeEntry(entry);
    assert.ok(result.ok);
    closest = Math.max(closest, result.bytes.length / entrySize(entry));
    assert.ok(
      result.bytes.length <= entrySize(entry),
      `round ${round}: ${result.bytes.length} bytes, size ${entrySize(entry)}`,
    );
  }

  assert.ok(closest > 0.9, `the longest entry reached only ${closest} of its size`);
});

const deletion = (fields: readonly v1.StoredField[]): v1.Entry => ({
  format: 1,
  author: { id: "x".repeat(128) },
  clientId: "x".repeat(64),
  editNumber: Number.MAX_SAFE_INTEGER,
  digest: new Uint8Array(32),
  changes: [{ kind: { case: "deleted", value: { object: { id: "o", type: "t", fields } } } }],
});

const fill = (value: v1.Value): readonly v1.StoredField[] => {
  const fields: v1.StoredField[] = [];
  let size = 256 + 2;

  for (;;) {
    const field = { name: fields.length.toString(36), value, writer: { id: "x".repeat(128) } };
    size += 256 + length(field.name) + valueSize(value);

    if (size > v1.maxSize.canvasObject) return fields;
    fields.push(field);
  }
};

const fullObjects: readonly (readonly [string, v1.Value, number])[] = [
  ["as many fields as fit", { kind: { case: "whole", value: Number.MIN_SAFE_INTEGER } }, 1_015],
  ["the largest values", { kind: { case: "text", value: "x".repeat(65_000) } }, 4],
];

for (const [what, value, count] of fullObjects) {
  test(`an object with ${what} can be deleted`, () => {
    const entry = deletion(fill(value));
    const [change] = entry.changes;
    assert.ok(change?.kind.case === "deleted");
    assert.equal(change.kind.value.object.fields.length, count);

    const written = v1.encodeEntry(entry);
    assert.ok(written.ok, written.ok ? "" : `${written.refusal.reason} ${written.refusal.field}`);
    assert.ok(written.bytes.length <= entrySize(entry));
    assert.ok(v1.decodeEntry(written.bytes).ok);
  });
}

test("the count of fields allows every object within the object limit", () => {
  const stored = schema.messages
    .find(({ name }) => name === "CanvasObject")
    ?.fields.find(({ name }) => name === "fields");
  assert.ok(stored?.maxCount !== undefined);
  assert.ok(stored.maxCount >= Math.floor(v1.maxSize.canvasObject / 256));
});
