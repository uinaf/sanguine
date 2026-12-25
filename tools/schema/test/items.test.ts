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
  encodeSnapshotPart,
  type Entry,
  type Field,
  itemsInEdit,
  itemsInEntry,
  maxBytes,
  maxItems,
  maxSize,
  type SnapshotPart,
} from "../../../proto/gen/v1.ts";
import { mustAppear } from "../src/layout.ts";
import type { FieldType } from "../src/model.ts";
import { entrySize, largestUndo, objectSize, shortTexts, undoOf } from "./entries.ts";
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

const mostChanges = largest((count) => 1024 + count * objectWith(0) <= maxSize.entry);

test("the limits on counts allow all that the entry limit allows, and nothing more", () => {
  for (const message of ["CanvasObject", "Create", "DragPreview"]) {
    assert.equal(maxCount(message, "fields"), mostFields, message);
  }

  for (const message of ["Edit", "EditContent", "SavedEdit"]) {
    assert.equal(maxCount(message, "changes"), mostChanges, message);
  }

  assert.deepEqual([maxItems.edit, maxItems.editContent], [mostTogether, mostTogether]);
});

test("the limits on writers allow all that the entry limit allows, and nothing more", () => {
  assert.equal(maxCount("Entry", "writers"), 1 + mostChanges);
  assert.ok(mostChanges + 1 + mostChanges <= maxItems.entry);

  for (let objects = 1; objects <= 128; objects += 1) {
    const fields = largest(
      (count) =>
        count <= objects * mostFields && entryWith(objects + count, objects) <= maxSize.entry,
    );

    assert.ok(1 + fields <= 1 + mostChanges, `${fields} writers in ${objects} objects`);
    assert.ok(objects + fields + 1 + fields <= maxItems.entry, `${objects} objects`);
  }
});

const textSizes = shortTexts.map((_, count) =>
  Buffer.byteLength(shortTexts.slice(0, count).join("")),
);

const textsOf = (count: number): number => textSizes[count] ?? Number.POSITIVE_INFINITY;

const undoWith = (objects: number, fields: number, deleted: number): number => {
  const larger = objects === 0 ? 0 : fields % objects;
  const each = objects === 0 ? 0 : Math.floor(fields / objects);

  return (
    1024 +
    256 * (objects + deleted + fields) +
    textsOf(objects + deleted) +
    larger * textsOf(each + 1) +
    (objects - larger) * textsOf(each)
  );
};

test("the limits on an undo allow all that the entry limit allows, and nothing more", () => {
  assert.equal(maxCount("UndoneObject", "back"), mostFields);
  assert.equal(maxCount("UndoneObject", "kept_parts"), mostFields);

  const mostLines = largest((count) => undoWith(0, 0, count) <= maxSize.entry);
  assert.equal(maxCount("Undo", "objects"), mostLines);

  let items = 0;
  let writers = 0;

  for (let objects = 1; objects <= 40; objects += 1) {
    let deleted = mostLines;

    for (let fields = objects; fields <= objects * mostFields; fields += 1) {
      while (deleted >= 0 && undoWith(objects, fields, deleted) > maxSize.entry) {
        deleted -= 1;
      }

      if (deleted < 0) {
        break;
      }

      items = Math.max(items, 1 + fields + objects + deleted + fields + deleted);
      writers = Math.max(writers, 1 + fields);
    }
  }

  assert.equal(maxItems.entry, items);
  assert.ok(writers <= (maxCount("Entry", "writers") ?? 0));

  const undo = largestUndo();
  assert.equal(itemsInEntry(undo), items);
  assert.ok(entrySize(undo) <= maxSize.entry);
  assert.equal(entrySize(undo), undoWith(3, 3 * 1015, 1014));
  assert.ok(entrySize(undoOf(3, 1015, 1015)) > maxSize.entry);

  const bytes = encodeEntry(undo);
  assert.ok(bytes.ok);
  assert.ok(decodeEntry(bytes.bytes).ok);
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

const object = { id: "o", type: "t", fields: [] };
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

for (const [message, name] of [
  ["SnapshotPart", "writers"],
  ["SnapshotPart", "objects"],
  ["SnapshotPart", "deleted_ids"],
  ["SnapshotPart", "clients"],
  ["SnapshotPart", "runs"],
  ["SnapshotClient", "saved"],
  ["SnapshotRun", "earlier"],
] as const) {
  test(`a full part never reaches the limit on ${message}.${name}`, () => {
    const list = schema.messages
      .find((found) => found.name === message)
      ?.fields.find((field) => field.name === name);

    assert.ok(list?.maxCount !== undefined);
    assert.ok(list.maxCount >= maxBytes.snapshotPart / smallest(list.type));
  });
}

const mostBytes = Number.MAX_SAFE_INTEGER;

const partWith = (names: ReadonlyArray<string>, id: string, value: string): SnapshotPart => ({
  format: 1,
  position: mostBytes,
  number: 2 ** 32 - 1,
  more: true,
  writers: names.map((_, at) => ({
    id: String(at).padStart(64, "a"),
    agent: { run: mostBytes, personId: "p".repeat(64) },
  })),
  objects: [
    {
      id,
      type: id,
      fields: names.map((name, at) => ({
        name,
        value: { kind: { case: "text", value } },
        writer: at + 1,
        position: mostBytes,
      })),
      gonePosition: mostBytes,
    },
  ],
  deletedIds: [],
  clients: [],
  runs: [],
});

for (const [what, names, id, value] of [
  ["the most fields", shortNames.slice(0, mostFields), "o", ""],
  ["one field less and long ids", shortNames.slice(0, mostFields - 1), "o".repeat(64), ""],
  ["the longest texts", ["a", "b", "c"], "o".repeat(64), "x".repeat(65_536)],
] as const) {
  test(`an object with ${what} fits into one part with all its writers`, () => {
    const fields = names.map((name): Field => ({ name, value: { kind: { case: "text", value } } }));
    const size = objectSize(id, id, fields);
    assert.ok(size <= maxSize.canvasObject && size > 0.7 * maxSize.canvasObject);

    const part = encodeSnapshotPart(partWith(names, id, value));
    assert.ok(part.ok);
    assert.ok(part.bytes.length <= maxBytes.snapshotPart, `${part.bytes.length} bytes`);
  });
}

const createOf = (objectId: string, fields: number): Change => ({
  kind: { case: "create", value: { objectId, type: "t", fields: fieldsOf(fields) } },
  seenUpTo: 0,
});

const densest = [
  ...shortNames.slice(0, 31).map((id) => createOf(id, 128)),
  createOf("o", maxItems.edit - 31 * 129 - 1),
];

const entryOf = (changes: ReadonlyArray<Change>): Entry => ({
  format: 4,
  writers: [{ id: "a" }],
  savedAt: 1,
  kind: {
    case: "edit",
    value: {
      clientId: "c",
      number: 1,
      digest: new Uint8Array(32),
      oldestOpenEdit: 1,
      changes: changes.flatMap(({ kind }) =>
        kind.case === "create" ? [{ kind: { case: "created", value: kind.value } }] : [],
      ),
    },
  },
});

test("an edit with the most items can be saved, and goes through every message", () => {
  const entry = entryOf(densest);
  const edit = editOf(densest);
  assert.equal(itemsInEdit(edit), maxItems.edit);
  assert.equal(itemsInEntry(entry), 1 + maxItems.edit);
  assert.ok(itemsInEntry(entry) <= maxItems.entry);
  assert.ok(entrySize(entry) <= maxSize.entry);
  assert.ok(entrySize(entry) + 257 > maxSize.entry, "one more field would fit");

  const written = encodeEntry(entry);
  assert.ok(written.ok);
  assert.ok(decodeEntry(written.bytes).ok);
  const sent = encodeClientMessage({ oldestOpenEdit: 1, kind: { case: "edit", value: edit } });
  assert.ok(sent.ok);
  assert.ok(decodeClientMessage(sent.bytes).ok);
});

const proposalOf = (changes: ReadonlyArray<Change>): Proposal => ({
  sender: { id: "a" },
  oldestOpenEdit: 1,
  seenCountsTo: 0,
  edit: editOf(changes),
});

const decide = (proposals: ReadonlyArray<Proposal>): CoreInput => ({
  kind: { case: "decide", value: { proposals, savedAt: 1, heldIds: [] } },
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
  const more: Change = { kind: { case: "delete", value: { objectId: "o" } }, seenUpTo: 0 };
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
  const change: Change = { kind: { case: "delete", value: { objectId: "o" } }, seenUpTo: 0 };

  const half = times(coreItems.coreInput / 2, proposalOf([change]));
  const full = encodeCoreInput(preview(half));
  assert.ok(full.ok);
  assert.ok(decodeCoreInput(full.bytes).ok);

  const over = preview([...half.slice(1), proposalOf([change, change])]);
  assert.equal(itemsInCoreInput(over), coreItems.coreInput + 1);
  assert.deepEqual(refusalOf(encodeCoreInput(over)), { reason: "too_many", field: "CoreInput" });
});
