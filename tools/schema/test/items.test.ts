import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  type CoreInput,
  type CoreOutput,
  decodeCoreInput,
  decodeCoreOutput,
  encodeCoreInput,
  encodeCoreOutput,
  itemsInCoreInput,
  maxItems as coreItems,
  type Proposal,
  type View,
} from "../../../packages/core/gen/core.ts";
import {
  type Change,
  decodeClientMessage,
  decodeEdit,
  decodeEntry,
  encodeClientMessage,
  encodeEdit,
  encodeEntry,
  type Entry,
  type Field,
  itemsInEdit,
  itemsInEntry,
  maxItems,
  maxSize,
  type StoredChange,
  type Value,
} from "../../../proto/gen/v1.ts";
import { mustAppear } from "../src/layout.ts";
import type { FieldType } from "../src/model.ts";
import { entrySize, objectSize } from "./entries.ts";
import { atTop, fromTop, heldAtTop, zero } from "./tree.ts";
import { editOf, mostItems, times } from "./shapes.ts";
import { refusalOf } from "./values.ts";
import { schema } from "./schema.ts";

const maxCount = (message: string, field: string): number | undefined =>
  schema.messages.find(({ name }) => name === message)?.fields.find(({ name }) => name === field)
    ?.maxCount;

const shortNames = Array.from({ length: 2048 }, (_, code) => String.fromCodePoint(code));

const fieldsOf = (count: number): ReadonlyArray<Field> =>
  shortNames
    .slice(0, count)
    .map((name) => ({ name, value: { kind: { case: "nothing", value: {} } } }));

const objectSizes = shortNames.map((_, fields) => objectSize("o", "t", fieldsOf(fields)));
const objectWith = (fields: number): number => objectSizes[fields] ?? Number.POSITIVE_INFINITY;

const largest = (fits: (count: number) => boolean): number => {
  let count = 0;

  while (fits(count + 1)) {
    count += 1;
  }

  return count;
};

const mostFields = largest((count) => objectWith(count) <= maxSize.canvasObject);

const entryWith = (items: number, objects: number): number => {
  const fields = items - objects;
  const larger = fields % objects;
  const each = Math.floor(fields / objects);

  return 1024 + larger * objectWith(each + 1) + (objects - larger) * objectWith(each);
};

const mostTogether = largest((items) =>
  Array.from({ length: Math.min(items, 128) }, (_, index) => index + 1).some(
    (objects) =>
      items - objects <= objects * mostFields && entryWith(items, objects) <= maxSize.entry,
  ),
);

const smallestChange = 256 + 1;
const mostChanges = largest((count) => 1024 + count * smallestChange <= maxSize.entry);

test("the limits on counts allow all that the entry limit allows, and nothing more", () => {
  for (const message of ["CanvasObject", "Create", "DragPreview"]) {
    assert.equal(maxCount(message, "fields"), mostFields, message);
  }

  for (const message of ["Edit", "EditContent", "SavedEdit"]) {
    assert.equal(maxCount(message, "changes"), mostChanges, message);
  }

  assert.ok(mostTogether < mostChanges, "no mix of creates has more items than the point sets");
  assert.deepEqual([maxItems.edit, maxItems.editContent], [mostChanges, mostChanges]);
});

test("the limits on writers allow all that the entry limit allows, and nothing more", () => {
  assert.equal(maxCount("Entry", "writers"), 1 + mostChanges);
  assert.equal(maxItems.entry, mostChanges + 1 + mostChanges);

  assert.ok(entrySize(storedEntry()) + mostChanges * smallestChange <= maxSize.entry);

  for (const [what, change] of storedChanges) {
    const entry = storedEntry([change]);
    const size = entrySize(entry) - entrySize(storedEntry());
    const writers = entry.writers.length - 1;
    const items = itemsInEntry(entry) - 1 - writers;

    assert.ok(size >= smallestChange, `${what}: more changes would fit`);
    assert.ok(size >= writers * smallestChange, `${what}: more writers would fit`);
    assert.ok(size >= items * smallestChange, `${what}: more items would fit`);
  }
});

const deletedWith = (fields: number, ancestors: number): StoredChange => ({
  kind: {
    case: "deleted",
    value: {
      object: {
        ...{ id: "o", type: "t", ...atTop, placeWriter: fields + 2, pointWriter: fields + 3 },
        fields: fieldsOf(fields).map((field, at) => ({ ...field, writer: at + 2 })),
      },
      ancestors: times(ancestors, { id: "p", point: zero }),
    },
  },
});

const order = Uint8Array.of(128);
const replacedPlace = { replacedPlace: atTop.place, replacedPlaceWriter: 2 };
const nothing: Value = { kind: { case: "nothing", value: {} } };

const setNothing: StoredChange = {
  kind: {
    case: "fieldSet",
    value: {
      objectId: "o",
      field: { name: "n", value: nothing },
      replaced: nothing,
      replacedWriter: 2,
    },
  },
};

const storedChanges: readonly [
  readonly [string, StoredChange],
  ...ReadonlyArray<readonly [string, StoredChange]>,
] = [
  [
    "a point",
    {
      kind: {
        case: "pointSet",
        value: { objectId: "o", point: zero, replaced: zero, replacedWriter: 2 },
      },
    },
  ],
  [
    "an order key",
    {
      kind: {
        case: "orderSet",
        value: { objectId: "o", order, replaced: order, replacedWriter: 2 },
      },
    },
  ],
  [
    "a move",
    {
      kind: {
        case: "moved",
        value: {
          ...{ objectId: "o", ...atTop, ...replacedPlace },
          ...{ replacedPoint: zero, replacedPointWriter: 3 },
        },
      },
    },
  ],
  ["a field", setNothing],
  ...[0, 1, 2, mostFields].flatMap((fields) =>
    [0, 1, 63].map(
      (ancestors) =>
        [
          `a delete with ${fields} fields and ${ancestors} ancestors`,
          deletedWith(fields, ancestors),
        ] as const,
    ),
  ),
];

const writersOf = ({ kind }: StoredChange): number => {
  switch (kind.case) {
    case "deleted":
      return kind.value.object.pointWriter;
    case "moved":
      return kind.value.replacedPointWriter;
    case "pointSet":
    case "orderSet":
    case "fieldSet":
      return kind.value.replacedWriter;
    case "created":
    case "unknown":
      return 1;
  }
};

const storedEntry = (changes: ReadonlyArray<StoredChange> = []): Entry => ({
  format: 3,
  writers: times(Math.max(1, ...changes.map(writersOf)), { id: "a" }),
  savedAt: 1,
  kind: {
    case: "edit",
    value: { clientId: "c", number: 1, digest: new Uint8Array(32), changes },
  },
});

const smallest = (type: FieldType): number => {
  if (type.kind === "text" || type.kind === "bytes") {
    return 2 + type.minBytes;
  }

  if (type.kind !== "message") {
    return 2;
  }

  const fields = schema.messages.find(({ name }) => name === type.name)?.fields ?? [];

  return fields.filter(mustAppear).reduce((size, field) => size + smallest(field.type), 2);
};

const object = { id: "o", type: "t", fields: [], ...heldAtTop };
const client = { clientId: "c", floor: 1, settled: [] };

const settled = {
  number: 1,
  digest: new Uint8Array(32),
  outcome: { case: "unknown" },
} as const;

const viewOf = (part: Partial<View>): CoreOutput => ({
  kind: {
    case: "view",
    value: { head: 0, objects: [], deletedIds: [], clients: [], more: false, writers: [], ...part },
  },
});

const shownOf = (count: number): CoreOutput => ({
  kind: { case: "shown", value: { objects: times(count, object), more: false, writers: [] } },
});

const changesOf = (count: number): CoreOutput => ({
  kind: {
    case: "changes",
    value: {
      number: 1,
      whole: true,
      objects: times(count, object),
      removedIds: [],
      more: false,
      writers: [],
    },
  },
});

const author = { id: "a" };

const pages: ReadonlyArray<readonly [string, string, string, (count: number) => CoreOutput]> = [
  ["View", "View", "objects", (count) => viewOf({ objects: times(count, object) })],
  ["View", "View", "deleted_ids", (count) => viewOf({ deletedIds: times(count, "o") })],
  ["View", "View", "clients", (count) => viewOf({ clients: times(count, client) })],
  [
    "View",
    "ClientRecord",
    "settled",
    (count) => viewOf({ clients: [{ ...client, settled: times(count, settled) }] }),
  ],
  ["Shown", "Shown", "objects", shownOf],
  ["Changes", "Changes", "objects", changesOf],
  ["View", "View", "writers", (count) => viewOf({ writers: times(count, author) })],
];

const sizeOf = (output: CoreOutput): number => {
  const written = encodeCoreOutput(output);
  assert.ok(written.ok);

  return written.bytes.length;
};

for (const [page, message, name, outputOf] of pages) {
  test(`a full page never reaches the limit on ${message}.${name}`, () => {
    const pageBytes = schema.messages.find((found) => found.name === page)?.maxBytes;

    const list = schema.messages
      .find((found) => found.name === message)
      ?.fields.find((field) => field.name === name);

    assert.ok(pageBytes !== undefined && list?.maxCount !== undefined);

    const size = smallest(list.type);
    assert.equal(sizeOf(outputOf(2)) - sizeOf(outputOf(1)), size);

    const most = Math.floor(pageBytes / size);
    assert.ok(list.maxCount >= most, `${list.maxCount} is less than ${most}`);

    const dense = encodeCoreOutput(outputOf(Math.floor((pageBytes - 64) / size)));
    assert.ok(dense.ok, dense.ok ? "" : `${dense.refusal.reason} ${dense.refusal.field}`);

    const read = decodeCoreOutput(dense.bytes);
    assert.ok(read.ok);

    const again = encodeCoreOutput(read.value);
    assert.ok(again.ok && Buffer.compare(again.bytes, dense.bytes) === 0);
  });
}

const densest: ReadonlyArray<Change> = times(maxItems.edit, {
  kind: { case: "setPoint", value: { objectId: "o", ...fromTop, point: zero } },
});

const [[, pointSet]] = storedChanges;

test("an edit with the most items can be saved, and goes through every message", () => {
  const entry = storedEntry(times(maxItems.edit, pointSet));
  const edit = editOf(densest);
  assert.equal(itemsInEdit(edit), maxItems.edit);
  assert.equal(itemsInEntry(entry), 2 + maxItems.edit);
  assert.ok(itemsInEntry(entry) <= maxItems.entry);
  assert.ok(entrySize(entry) <= maxSize.entry);
  assert.ok(entrySize(entry) + smallestChange > maxSize.entry, "one more would fit");

  const written = encodeEntry(entry);
  assert.ok(written.ok);
  assert.ok(decodeEntry(written.bytes).ok);
  const sent = encodeClientMessage({ oldestOpenEdit: 1, kind: { case: "edit", value: edit } });
  assert.ok(sent.ok);
  assert.ok(decodeClientMessage(sent.bytes).ok);
});

const proposalOf = (changes: ReadonlyArray<Change>): Proposal => ({
  author: { id: "a" },
  oldestOpenEdit: 1,
  edit: editOf(changes),
});

const decide = (proposals: ReadonlyArray<Proposal>): CoreInput => ({
  kind: { case: "decide", value: { proposals, savedAt: 1 } },
});

test("the largest edit fits alone in an input, and many of them fit together", () => {
  assert.ok(20 * (1 + maxItems.edit) < coreItems.coreInput);
  const input = decide(times(20, proposalOf(densest)));
  assert.equal(itemsInCoreInput(input), 20 * (1 + maxItems.edit));
  const written = encodeCoreInput(input);
  assert.ok(written.ok);
  assert.ok(decodeCoreInput(written.bytes).ok);
});

const one: Field = { name: "n", value: { kind: { case: "unknown" } } };

test("an edit with one item too many is refused by its own limit", () => {
  const { changes } = mostItems(one);
  const more: Change = { kind: { case: "delete", value: { objectId: "o", ...fromTop } } };
  assert.ok(encodeEdit(editOf(changes)).ok);
  assert.deepEqual(refusalOf(encodeEdit(editOf([...changes, more]))), {
    reason: "too_many",
    field: "Edit",
  });
  assert.deepEqual(refusalOf(encodeCoreInput(decide([proposalOf([...changes, more])]))), {
    reason: "too_many",
    field: "Edit",
  });
});

test("reading stops at the item that is too many", () => {
  const full = encodeEdit(mostItems(one));
  assert.ok(full.ok);
  assert.ok(decodeEdit(full.bytes).ok);
  const over = Uint8Array.of(...full.bytes, 0x22, 0);
  assert.deepEqual(refusalOf(decodeEdit(over)), { reason: "too_many", at: full.bytes.length });
});

const preview = (proposals: ReadonlyArray<Proposal>): CoreInput => ({
  kind: { case: "preview", value: { proposals } },
});

test("an input has room for 100,000 items and not one more", () => {
  const change: Change = { kind: { case: "delete", value: { objectId: "o", ...fromTop } } };

  const half = times(coreItems.coreInput / 2, proposalOf([change]));
  const full = encodeCoreInput(preview(half));
  assert.ok(full.ok);
  assert.ok(decodeCoreInput(full.bytes).ok);

  const over = preview([...half.slice(1), proposalOf([change, change])]);
  assert.equal(itemsInCoreInput(over), coreItems.coreInput + 1);
  assert.deepEqual(refusalOf(encodeCoreInput(over)), { reason: "too_many", field: "CoreInput" });
});
