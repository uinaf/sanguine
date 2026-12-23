import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "vite-plus/test";
import {
  type Change,
  type CoreInput,
  decodeClientMessage,
  decodeCoreInput,
  decodeEdit,
  decodeEntry,
  encodeClientMessage,
  encodeCoreInput,
  encodeEdit,
  encodeEntry,
  type Entry,
  type Field,
  itemsInCoreInput,
  itemsInEdit,
  itemsInEntry,
  maxItems,
  maxSize,
  type Proposal,
} from "../../../proto/gen/v1.ts";
import { readSchema } from "../src/model.ts";
import { entrySize, objectSize } from "./entries.ts";
import { editOf, mostItems, times } from "./shapes.ts";
import { refusalOf } from "./values.ts";

const schema = readSchema(
  readFileSync(resolve(import.meta.dirname, "../../../proto/v1/sanguine.proto"), "utf8"),
);

const maxCount = (message: string, field: string): number | undefined =>
  schema.messages.find(({ name }) => name === message)?.fields.find(({ name }) => name === field)
    ?.maxCount;

const shortNames = Array.from({ length: 2048 }, (_, code) => String.fromCodePoint(code));

const fieldsOf = (count: number): ReadonlyArray<Field> =>
  shortNames
    .slice(0, count)
    .map((name) => ({ name, value: { kind: { case: "nothing", value: {} } } }));

const objectWith = (fields: number): number => objectSize("o", "t", fieldsOf(fields));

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

  for (const message of ["Edit", "EditContent", "Entry"]) {
    assert.equal(maxCount(message, "changes"), mostChanges, message);
  }

  assert.deepEqual(
    [maxItems.edit, maxItems.editContent, maxItems.entry],
    [mostTogether, mostTogether, mostTogether],
  );
});

const createOf = (objectId: string, fields: number): Change => ({
  kind: { case: "create", value: { objectId, type: "t", fields: fieldsOf(fields) } },
});

const densest = [
  ...shortNames.slice(0, 31).map((id) => createOf(id, 128)),
  createOf("o", maxItems.edit - 31 * 129 - 1),
];

const entryOf = (changes: ReadonlyArray<Change>): Entry => ({
  format: 1,
  author: { id: "a" },
  clientId: "c",
  editNumber: 1,
  digest: new Uint8Array(32),
  changes: changes.flatMap(({ kind }) =>
    kind.case === "create" ? [{ kind: { case: "created", value: kind.value } }] : [],
  ),
});

test("an edit with the most items can be saved, and goes through every message", () => {
  const entry = entryOf(densest);
  const edit = editOf(densest);
  assert.equal(itemsInEdit(edit), maxItems.edit);
  assert.equal(itemsInEntry(entry), maxItems.entry);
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
  author: { id: "a" },
  oldestOpenEdit: 1,
  edit: editOf(changes),
});

const decide = (proposals: ReadonlyArray<Proposal>): CoreInput => ({
  kind: { case: "decide", value: { proposals } },
});

test("the largest edit fits alone in an input, and many of them fit together", () => {
  assert.ok(20 * (1 + maxItems.edit) < maxItems.coreInput);
  const input = decide(times(20, proposalOf(densest)));
  assert.equal(itemsInCoreInput(input), 20 * (1 + maxItems.edit));
  const written = encodeCoreInput(input);
  assert.ok(written.ok);
  assert.ok(decodeCoreInput(written.bytes).ok);
});

const one: Field = { name: "n", value: { kind: { case: "unknown" } } };

test("an edit with one item too many is refused by its own limit", () => {
  const { changes } = mostItems(one);
  const more: Change = { kind: { case: "delete", value: { objectId: "o" } } };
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
  const change: Change = { kind: { case: "delete", value: { objectId: "o" } } };

  const half = times(maxItems.coreInput / 2, proposalOf([change]));
  const full = encodeCoreInput(preview(half));
  assert.ok(full.ok);
  assert.ok(decodeCoreInput(full.bytes).ok);

  const over = preview([...half.slice(1), proposalOf([change, change])]);
  assert.equal(itemsInCoreInput(over), maxItems.coreInput + 1);
  assert.deepEqual(refusalOf(encodeCoreInput(over)), { reason: "too_many", field: "CoreInput" });
});
