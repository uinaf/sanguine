import {
  type Author,
  type CanvasObject,
  type Entry,
  KeptReason,
  maxItems,
  maxSize,
  type Place,
  type Returned,
  type StoredChange,
  type StoredField,
  type Undo,
  type UndoneObject,
  type Value,
} from "../../../proto/gen/v1.ts";
import { atTop, heldAtTop, longPlace, longPoint, zero } from "./tree.ts";

const longWhole: Value = { kind: { case: "whole", value: Number.MIN_SAFE_INTEGER } };
const nothing: Value = { kind: { case: "nothing", value: {} } };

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
    512 + length(id) + length(type),
  );

const changeSize = ({ kind }: StoredChange): number => {
  switch (kind.case) {
    case "created":
      return objectSize(kind.value.objectId, kind.value.type, kind.value.fields);
    case "deleted": {
      const { object, ancestors } = kind.value;

      return objectSize(object.id, object.type, object.fields) + 256 * ancestors.length;
    }

    case "pointSet":
      return 256 + length(kind.value.objectId);
    case "orderSet":
      return 512 + length(kind.value.objectId);
    case "moved":
      return 768 + length(kind.value.objectId);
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

const undoneSize = ({ objectId, back, keptFields, ...line }: UndoneObject): number =>
  64 +
  length(objectId) +
  back.reduce(
    (size, { name, value }) => size + 32 + length(name) + (value ? valueSize(value) : 0),
    0,
  ) +
  keptFields.reduce((size, { field }) => size + 32 + length(field), 0) +
  (line.place ? 48 + placeSize(line.place) : 0) +
  (line.point ? 32 : 0) +
  (line.placeStays === 0 ? 0 : 32) +
  (line.pointStays === 0 ? 0 : 32);

const returnedSize = ({ object: { id, type, place, fields } }: Returned): number =>
  160 +
  length(id) +
  length(type) +
  placeSize(place) +
  fields.reduce((size, { name, value }) => size + 32 + length(name) + valueSize(value), 0);

const undoSize = ({ objects, returned }: Undo): number =>
  objects.reduce((size, object) => size + undoneSize(object), 0) +
  returned.reduce((size, object) => size + returnedSize(object), 0);

const placeSize = ({ parentId, order }: Place): number => length(parentId) + order.length;

export const changesOf = ({ kind }: Entry): ReadonlyArray<StoredChange> =>
  kind.case === "edit" ? kind.value.changes : [];

export const entrySize = (entry: Entry): number =>
  entry.kind.case === "undo"
    ? 1024 + 160 * entry.writers.length + undoSize(entry.kind.value)
    : changesOf(entry).reduce((size, change) => size + changeSize(change), 1024);

/** As long as an author can be, and another one for each number. */
export const longAuthor = (number: number): Author => ({
  id: number.toString(36).padStart(64, "x"),
  agent: { run: Number.MAX_SAFE_INTEGER, personId: "x".repeat(64) },
});

const entryOf = (writers: number, changes: ReadonlyArray<StoredChange>): Entry => ({
  format: 6,
  writers: Array.from({ length: writers }, (_, at) => longAuthor(at)),
  savedAt: Number.MAX_SAFE_INTEGER,
  kind: {
    case: "edit",
    value: {
      clientId: "x".repeat(64),
      number: Number.MAX_SAFE_INTEGER,
      digest: new Uint8Array(32),
      oldestOpenEdit: Number.MAX_SAFE_INTEGER,
      changes,
    },
  },
});

/** Deletes an object on the deepest level, of which somebody else wrote each property. */
export const deletion = (all: ReadonlyArray<StoredField>): Entry => {
  const fields = all.map((field, at) => ({ ...field, writer: at + 2 }));

  const object: CanvasObject = {
    ...{ id: "o", type: "t", fields, place: longPlace, point: longPoint },
    ...{ placeWriter: all.length + 2, pointWriter: all.length + 3 },
  };

  const ancestors = Array.from({ length: 63 }, () => ({ id: "x".repeat(64), point: longPoint }));

  return entryOf(3 + all.length, [{ kind: { case: "deleted", value: { object, ancestors } } }]);
};

const smallest = (at: number): StoredChange => ({
  kind: {
    case: "pointSet",
    value: { objectId: "o", point: longPoint, replaced: zero, replacedWriter: at + 2 },
  },
});

/** As many changes as the size of an entry leaves room for, and somebody else in each of them. */
export const mostWriters = (): Entry => {
  const count = Math.floor((maxSize.entry - 1024) / changeSize(smallest(0)));

  return entryOf(
    1 + count,
    Array.from({ length: count }, (_, at) => smallest(at)),
  );
};

type Lines = Partial<Pick<Undo, "objects" | "returned">>;

const longId = (at: number): string => at.toString(36).padStart(64, "o");

const line = (objectId: string, rest: Partial<UndoneObject>): Lines => ({
  objects: [
    {
      ...{ objectId, back: [], keptFields: [], removed: false },
      ...{ placeStays: 0, placeWriter: 0, pointStays: 0, pointWriter: 0 },
      ...{ objectStays: 0, objectWriter: 0, ...rest },
    },
  ],
});

const longName = "x".repeat(64);

type MakeLine = readonly [writers: number, make: (first: number, id: string) => Lines];

const undoLines = {
  "a field that goes back": [
    1,
    (first, id) => line(id, { back: [{ name: longName, value: longWhole, writer: first }] }),
  ],
  "a field that is kept": [
    1,
    (first, id) =>
      line(id, { keptFields: [{ field: longName, reason: KeptReason.changed, writer: first }] }),
  ],
  "a point that goes back": [1, (first, id) => line(id, { point: longPoint, pointWriter: first })],
  "a move that goes back": [
    2,
    (first, id) =>
      line(id, {
        ...{ place: longPlace, placeWriter: first },
        ...{ point: longPoint, pointWriter: first + 1 },
      }),
  ],
  "a move that stays": [
    2,
    (first, id) =>
      line(id, {
        ...{ placeStays: KeptReason.changed, placeWriter: first },
        ...{ pointStays: KeptReason.changed, pointWriter: first + 1 },
      }),
  ],
  "an object that comes back": [
    3,
    (first, id) => ({
      returned: [
        {
          object: {
            ...{ id, type: "t".repeat(64), place: longPlace, point: longPoint },
            fields: [{ name: longName, value: longWhole, writer: first }],
            ...{ placeWriter: first + 1, pointWriter: first + 2 },
          },
          ...{ elsewhere: true, clamped: true },
        },
      ],
    }),
  ],
  "an object that goes": [0, (_, id) => line(id, { removed: true })],
  "an object that stays": [
    1,
    (first, id) => line(id, { objectStays: KeptReason.inUse, objectWriter: first }),
  ],
} as const satisfies Record<string, MakeLine>;

type UndoLine = keyof typeof undoLines;

export const undoKinds = [
  "a field that goes back",
  "a field that is kept",
  "a point that goes back",
  "a move that goes back",
  "a move that stays",
  "an object that comes back",
  "an object that goes",
  "an object that stays",
] as const satisfies ReadonlyArray<UndoLine>;

/** An undo with this many objects of one kind, all with the longest ids. */
export const undoOf = (kind: UndoLine, count: number): Entry => {
  const [each, make]: MakeLine = undoLines[kind];
  const lines = Array.from({ length: count }, (_, at) => make(2 + at * each, longId(at)));

  return {
    ...entryOf(1 + count * each, []),
    kind: {
      case: "undo",
      value: {
        clientId: "x".repeat(64),
        number: Number.MAX_SAFE_INTEGER,
        digest: new Uint8Array(32),
        oldestOpenEdit: Number.MAX_SAFE_INTEGER,
        run: Number.MAX_SAFE_INTEGER,
        objects: lines.flatMap(({ objects }) => objects ?? []),
        returned: lines.flatMap(({ returned }) => returned ?? []),
      },
    },
  };
};

/** All items that an entry can have, of the kind that takes the most memory for its size. */
export const largestUndo = (): Entry => undoOf("a move that goes back", (maxItems.entry - 3) / 3);

const created = (count: number): StoredChange => {
  const fields = Array.from({ length: count }, () => ({ name: "n", value: nothing }));

  return { kind: { case: "created", value: { objectId: "o", type: "t", fields, ...atTop } } };
};

/**
 * An entry with the most items that the codec takes, and one writer. No entry of the core has so many,
 * because it would be too large.
 */
export const mostItemsInEntry = (): Entry => {
  const count = Math.floor((maxItems.entry - 2) / 1015);
  const full = Array.from({ length: count }, () => created(1014));

  return entryOf(1, [...full, created(maxItems.entry - 2 - count * 1015)]);
};

export const fill = (value: Value): ReadonlyArray<StoredField> => {
  const fields: Array<StoredField> = [];
  let size = 512 + 2;

  for (;;) {
    const field = { name: fields.length.toString(36), value, writer: 1 };
    size += 256 + length(field.name) + valueSize(value);

    if (size > maxSize.canvasObject) {
      return fields;
    }

    fields.push(field);
  }
};

type FullObject = readonly [what: string, value: Value, count: number];

export const fullObjects: readonly [FullObject, FullObject] = [
  ["as many fields as fit", { kind: { case: "whole", value: Number.MIN_SAFE_INTEGER } }, 1014],
  ["the largest values", { kind: { case: "text", value: "x".repeat(65_000) } }, 4],
];

const longField = (length: number): StoredChange => ({
  kind: {
    case: "fieldSet",
    value: {
      objectId: "o",
      field: { name: "n", value: { kind: { case: "text", value: "x".repeat(length) } } },
      replaced: { kind: { case: "nothing", value: {} } },
      replacedWriter: 0,
    },
  },
});

export const largestEntry = (): Entry => {
  const full = Array.from({ length: 15 }, () => longField(65_536));
  const last = longField(maxSize.entry - entrySize(entryOf(1, full)) - 258);

  return entryOf(1, [...full, last]);
};

const field = (name: string, length: number): StoredField => ({
  name,
  value: { kind: { case: "text", value: "x".repeat(length) } },
  writer: 1,
});

/** One object of exactly the largest size. */
export const largestObject = (): CanvasObject => {
  const full = ["a", "b", "c"].map((name) => field(name, 65_536));
  const last = maxSize.canvasObject - objectSize("o", "t", full) - 257;

  return { id: "o", type: "t", fields: [...full, field("d", last)], ...heldAtTop };
};

export const fullEntries: ReadonlyArray<readonly [string, Entry]> = [
  ...fullObjects.map(([what, value]) => [`an object with ${what}`, deletion(fill(value))] as const),
  ["the most writers", mostWriters()],
  ["an entry of the largest size", largestEntry()],
  ["an undo with the most items", largestUndo()],
];
