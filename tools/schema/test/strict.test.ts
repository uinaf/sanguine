import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import { encodeCoreOutput } from "../../../packages/core/gen/core.ts";
import { encodeEntry } from "../../../proto/gen/v1.ts";
import { keyOf, slotsOf } from "../src/layout.ts";
import type { Message } from "../src/model.ts";
import { camel } from "../src/names.ts";
import type { Unknown } from "../strict/read.ts";
import { findUnknown } from "../strict/core.ts";
import { around, heldBy, knownBytes, nameOf, pathsFrom, type Step } from "./paths.ts";
import { rootOf } from "./roots.ts";
import { messageOf } from "./values.ts";
import { schema } from "./schema.ts";
import { atTop } from "./tree.ts";

const roots = [
  "Edit",
  "EditContent",
  "Entry",
  "SnapshotPart",
  "CoreInput",
  "CoreOutput",
  "ClientMessage",
  "ServerMessage",
] as const;

const NEW_FIELDS = [
  { number: 30, bytes: Uint8Array.of(0xf0, 1, 1) },
  { number: 100, bytes: Uint8Array.of(0xa2, 6, 2, 8, 1) },
  { number: 31, bytes: Uint8Array.of(0xfd, 1, 1, 2, 3, 4) },
];

const joined = (...parts: ReadonlyArray<Uint8Array>): Uint8Array => Buffer.concat(parts);

interface Case {
  readonly bytes: Uint8Array;
  readonly found: ReadonlyArray<Unknown>;
}

const casesOf = (message: Message, path: string): ReadonlyArray<Case> => {
  const whole = knownBytes(schema, message);

  return [
    { bytes: whole, found: [] },
    ...NEW_FIELDS.flatMap(({ number, bytes }) => {
      const found = [{ path, what: "field", number }] as const;

      return [
        { bytes: joined(bytes, whole), found },
        { bytes: joined(whole, bytes), found },
      ];
    }),
    ...slotsOf(message).flatMap((slot) => {
      if (slot.kind === "field") {
        return [];
      }

      const kind = { path: `${path}.${camel(slot.oneof.name)}`, what: "kind" } as const;

      const none = knownBytes(schema, {
        ...message,
        fields: message.fields.filter(({ oneof }) => oneof !== slot.oneof.name),
      });

      return [
        { bytes: none, found: [kind] },
        {
          bytes: joined(none, Uint8Array.of(0xf2, 1, 0)),
          found: [{ path, what: "field", number: 30 } as const, kind],
        },
      ];
    }),
    ...message.fields.flatMap((field) => {
      const { type } = field;

      if (type.kind !== "enum") {
        return [];
      }

      const values = schema.enums.find(({ name }) => name === type.name)?.values ?? [];
      const last = values.at(-1)?.number ?? 0;
      const here = `${path}.${camel(field.name)}`;
      const rest = knownBytes(schema, message, [field]);

      return [
        { bytes: joined(rest, Uint8Array.of(keyOf(field), last)), found: [] },
        {
          bytes: joined(rest, Uint8Array.of(keyOf(field), last + 1)),
          found: [{ path: here, what: "value", number: last + 1 } as const],
        },
        {
          bytes: joined(rest, Uint8Array.of(keyOf(field), 255, 255, 255, 255, 7)),
          found: [{ path: here, what: "value", number: 2 ** 31 - 1 } as const],
        },
      ];
    }),
  ];
};

const endOf = (root: Message, steps: ReadonlyArray<Step>): Message => {
  const last = steps.at(-1);
  const held = last === undefined ? undefined : heldBy(last.field);

  return held === undefined ? root : messageOf(schema, held);
};

for (const name of roots) {
  const root = messageOf(schema, name);

  test(`${name}: finds one unknown part at the end of every path, and nothing else`, () => {
    for (const steps of pathsFrom(schema, root)) {
      const path = nameOf(root, steps);

      for (const { bytes, found } of casesOf(endOf(root, steps), path)) {
        const data = around(schema, steps, bytes);
        assert.deepEqual(findUnknown(name, data), found, path);
        const read = rootOf(name).recode(data);
        assert.ok(read.ok, `${path}: ${JSON.stringify(read)}`);
      }
    }
  });
}

test("the paths reach every message, and every root and list of bytes is here", () => {
  assert.deepEqual(
    roots.toSorted(),
    schema.messages
      .flatMap((message) => (message.root === undefined ? [] : [message.name]))
      .toSorted(),
  );

  const reached = new Set(
    roots.flatMap((name) => {
      const root = messageOf(schema, name);

      return pathsFrom(schema, root).map((steps) => endOf(root, steps).name);
    }),
  );

  assert.deepEqual([...reached].toSorted(), schema.messages.map(({ name }) => name).toSorted());

  const bytes = schema.messages.flatMap(({ name, fields }) =>
    fields.flatMap((field) =>
      field.type.kind === "bytes"
        ? [`${name}.${field.name}: ${field.encodes ?? "not a message"}`]
        : [],
    ),
  );

  assert.deepEqual(bytes, [
    "Value.data: not a message",
    "Place.order: not a message",
    "SetOrder.order: not a message",
    "Edit.digest: not a message",
    "Edit.random: not a message",
    "EditContent.random: not a message",
    "OrderSet.order: not a message",
    "OrderSet.replaced: not a message",
    "SavedEdit.digest: not a message",
    "RunStarted.digest: not a message",
    "RunEnded.digest: not a message",
    "Undo.digest: not a message",
    "AccessEnded.request_id: not a message",
    "Entries.entries: Entry",
    "SavedNumber.digest: not a message",
    "EarlierOrder.order: not a message",
    "Question.digest: not a message",
    "Question.random: not a message",
    "Found.random: not a message",
    "Hello.page: not a message",
    "Mark.bytes: not a message",
    "EntryPart.bytes: not a message",
    "Compressed.deflate: ServerMessage",
    "EndAccess.request_id: not a message",
    "LoadPart.part: SnapshotPart",
    "ComparePart.part: SnapshotPart",
    "Batch.entries: Entry",
    "HeldNames.indexes: not a message",
    "SettledNumber.digest: not a message",
    "Part.part: SnapshotPart",
  ]);
});

const store = (bytes: Uint8Array): Uint8Array => {
  const written = encodeCoreOutput({
    kind: { case: "toStore", value: { expectedHead: 0, entries: [bytes], decided: [] } },
  });

  assert.ok(written.ok);

  return written.bytes;
};

test("a field that a core adds to a new entry is seen, though decodeEntry drops it", () => {
  const entry = encodeEntry({
    format: 5,
    writers: [{ id: "a" }],
    savedAt: 1,
    kind: {
      case: "edit",
      value: {
        clientId: "c",
        number: 1,
        digest: new Uint8Array(32),
        oldestOpenEdit: 1,
        changes: [
          { kind: { case: "created", value: { objectId: "o", type: "t", fields: [], ...atTop } } },
        ],
      },
    },
  });

  assert.ok(entry.ok);

  assert.deepEqual(findUnknown("CoreOutput", store(entry.bytes)), []);

  const added = joined(entry.bytes, Uint8Array.of(0x48, 1));
  assert.deepEqual(rootOf("Entry").recode(added), rootOf("Entry").recode(entry.bytes));

  assert.deepEqual(findUnknown("CoreOutput", store(added)), [
    { path: "CoreOutput.toStore.entries[0]", what: "field", number: 9 },
  ]);
});

const broken: ReadonlyArray<readonly [string, ReadonlyArray<number>]> = [
  ["a field that is cut short", [10, 5, 1]],
  ["a number that does not end", [16, 255]],
  ["a number that is too long", [16, ...Array.from({ length: 11 }, () => 255)]],
  ["a group", [11]],
  ["a known field of another wire type", [8, 1]],
];

for (const [what, bytes] of broken) {
  test(`${what} is an error and never an empty answer`, () => {
    assert.throws(() => findUnknown("Edit", Uint8Array.from(bytes)), /^Error: Edit/u);
  });
}

test("a message that is compressed twice is an error with its place", () => {
  const compressed = messageOf(schema, "ServerMessage").fields.find(
    ({ name }) => name === "compressed",
  );

  const deflate = messageOf(schema, "Compressed").fields.find(({ name }) => name === "deflate");
  assert.ok(compressed !== undefined && deflate !== undefined);

  const steps = [
    { from: messageOf(schema, "ServerMessage"), field: compressed },
    { from: messageOf(schema, "Compressed"), field: deflate },
  ];

  const twice = around(schema, [...steps, ...steps], new Uint8Array(0));

  assert.throws(() => findUnknown("ServerMessage", twice), {
    message: "ServerMessage.compressed.deflate.compressed.deflate: is compressed twice",
  });
});
