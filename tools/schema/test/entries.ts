import {
  type CanvasObject,
  type Entry,
  maxSize,
  type StoredChange,
  type StoredField,
  type Value,
} from "../../../proto/gen/v1.ts";

const length = (text: string): number => new TextEncoder().encode(text).length;

const valueSize = ({ kind }: Value): number => {
  if (kind.case === "text") {
    return length(kind.value);
  }

  return kind.case === "data" ? kind.value.length : 0;
};

export const objectSize = (
  id: string,
  type: string,
  fields: ReadonlyArray<{ readonly name: string; readonly value: Value }>,
): number =>
  fields.reduce(
    (size, field) => size + 256 + length(field.name) + valueSize(field.value),
    256 + length(id) + length(type),
  );

const changeSize = ({ kind }: StoredChange): number => {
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

export const entrySize = ({ changes }: Entry): number =>
  changes.reduce((size, change) => size + changeSize(change), 1024);

export const deletion = (fields: ReadonlyArray<StoredField>): Entry => ({
  format: 1,
  author: { id: "x".repeat(128) },
  clientId: "x".repeat(64),
  editNumber: Number.MAX_SAFE_INTEGER,
  digest: new Uint8Array(32),
  changes: [{ kind: { case: "deleted", value: { object: { id: "o", type: "t", fields } } } }],
});

export const fill = (value: Value): ReadonlyArray<StoredField> => {
  const fields: Array<StoredField> = [];
  let size = 256 + 2;

  for (;;) {
    const field = { name: fields.length.toString(36), value, writer: { id: "x".repeat(128) } };
    size += 256 + length(field.name) + valueSize(value);

    if (size > maxSize.canvasObject) {
      return fields;
    }

    fields.push(field);
  }
};

type FullObject = readonly [what: string, value: Value, count: number];

export const fullObjects: readonly [FullObject, FullObject] = [
  ["as many fields as fit", { kind: { case: "whole", value: Number.MIN_SAFE_INTEGER } }, 1015],
  ["the largest values", { kind: { case: "text", value: "x".repeat(65_000) } }, 4],
];

const longField = (length: number): StoredChange => ({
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

export const largestEntry = (): Entry => {
  const full = Array.from({ length: 15 }, () => longField(65_536));
  const start = { ...deletion([]), changes: full };

  return { ...start, changes: [...full, longField(maxSize.entry - entrySize(start) - 258)] };
};

/** One object of exactly the largest size. */
export const largestObject = (): CanvasObject => {
  const writer = { id: "x".repeat(128) };

  const field = (name: string, length: number): StoredField => ({
    name,
    value: { kind: { case: "text", value: "x".repeat(length) } },
    writer,
  });

  const full = ["a", "b", "c"].map((name) => field(name, 65_536));
  const last = maxSize.canvasObject - objectSize("o", "t", full) - 257;

  return { id: "o", type: "t", fields: [...full, field("d", last)] };
};

export const fullEntries: ReadonlyArray<readonly [string, Entry]> = [
  ...fullObjects.map(([what, value]) => [`an object with ${what}`, deletion(fill(value))] as const),
  ["an entry of the largest size", largestEntry()],
];
