import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  type Change,
  decodeEdit,
  decodeEditContent,
  decodeEntry,
  decodeServerMessage,
  type Edit,
  type Encoded,
  encodeEdit,
  encodeEditContent,
  encodeEntry,
  encodeServerMessage,
  type Entry,
  isKnownRefusalReason,
  type ReadRefusal,
  RefusalReason,
  type ValueKind,
  type WriteRefusal,
} from "../../../proto/gen/v1.ts";
import { below, seeded } from "./random.ts";
import { roots } from "./roots.ts";
import { editName, makeMessage, messageOf, refusalOf } from "./values.ts";
import { inOtherLibrary, schema } from "./schema.ts";
import { fromTop } from "./tree.ts";

const digest = new Uint8Array(32).fill(7);
const bytes = (...values: ReadonlyArray<number>): Uint8Array => Uint8Array.from(values);

const join = (...parts: ReadonlyArray<Uint8Array>): Uint8Array =>
  Uint8Array.from(parts.flatMap((part) => [...part]));

const encoded = (result: Encoded): Uint8Array => {
  assert.ok(result.ok, result.ok ? "" : `${result.refusal.reason} ${result.refusal.field}`);

  return result.bytes;
};

const anEdit: Edit = {
  clientId: "c1",
  number: 1,
  digest,
  changes: [
    { kind: { case: "delete", value: { type: "t", objectId: "o1", ...fromTop } }, seenUpTo: 0 },
  ],
  run: 0,
  countsIn: "",
  ...editName,
};

test("every root has a codec in this test", () => {
  const names = schema.messages.filter(({ root }) => root !== undefined).map(({ name }) => name);
  assert.deepEqual([...roots.keys()].toSorted(), names.toSorted());
});

for (const [name, { recode }] of roots) {
  test(`${name}: another protobuf library writes the same bytes`, () => {
    const type = inOtherLibrary(name);
    const random = seeded(23);

    for (let round = 0; round < 2000; round += 1) {
      const { value, plain } = makeMessage(schema, messageOf(schema, name), random);
      const data = Uint8Array.from(type.encode(plain).finish());
      const result = recode(data);
      assert.ok(result.ok, `round ${round}: ${JSON.stringify(result)}`);
      assert.deepEqual(result.value, value);
      assert.deepEqual(encoded(result.again), data);
    }
  });

  test(`${name}: damaged bytes give a value that is stable, or a refusal`, () => {
    const type = inOtherLibrary(name);
    const random = seeded(24);
    let refused = 0;

    for (let round = 0; round < 5000; round += 1) {
      const { plain } = makeMessage(schema, messageOf(schema, name), random);
      const data = Uint8Array.from(type.encode(plain).finish());
      const damage = 1 + below(random, 3);

      for (let count = 0; count < damage && data.length > 0; count += 1) {
        data[below(random, data.length)] = below(random, 256);
      }

      const result = recode(random() < 0.2 ? data.slice(0, below(random, data.length + 1)) : data);

      if (!result.ok) {
        refused += 1;
        continue;
      }

      const again = recode(encoded(result.again));
      assert.ok(again.ok);
      assert.deepEqual(again.value, result.value);
    }

    assert.ok(refused > 500, `only ${refused} refused`);
  });
}

test("the five kinds of value stay different", () => {
  const kinds: ReadonlyArray<ValueKind> = [
    { case: "nothing", value: {} },
    { case: "flag", value: false },
    { case: "whole", value: 0 },
    { case: "text", value: "" },
    { case: "data", value: bytes() },
  ];

  const seen = kinds.map((kind) => {
    const change: Change = {
      kind: {
        case: "setField",
        value: { type: "t", objectId: "o", field: { name: "n", value: { kind } } },
      },
      seenUpTo: 0,
    };

    const data = encoded(
      encodeEditContent({ changes: [change], run: 0, countsIn: "", ...editName }),
    );

    const back = decodeEditContent(data);
    assert.ok(back.ok);
    const [first] = back.value.changes;
    assert.ok(first?.kind.case === "setField");
    assert.equal(first.kind.value.field.value.kind.case, kind.case);

    return data.toString();
  });

  assert.equal(new Set(seen).size, 5);
});

const entry = (replacedWriter: number): Entry => ({
  format: 4,
  writers: [{ id: "ann" }, { id: "bot", agent: { run: 7, personId: "ann" } }],
  savedAt: 1,
  kind: {
    case: "edit",
    value: {
      clientId: "c1",
      number: 1,
      digest,
      oldestOpenEdit: 1,
      changes: [
        {
          kind: {
            case: "fieldSet",
            value: {
              objectId: "o",
              field: { name: "n", value: { kind: { case: "whole", value: 64 } } },
              replaced: { kind: { case: "nothing", value: {} } },
              replacedWriter,
            },
          },
        },
      ],
    },
  },
});

test("a field nobody wrote differs from a field set to nothing", () => {
  const writers = [0, 2].map((writer) => {
    const back = decodeEntry(encoded(encodeEntry(entry(writer))));
    assert.ok(back.ok);
    assert.ok(back.value.kind.case === "edit");
    const [change] = back.value.kind.value.changes;
    assert.ok(change?.kind.case === "fieldSet");

    return back.value.writers[change.kind.value.replacedWriter - 1];
  });

  assert.partialDeepStrictEqual(writers, [
    undefined,
    { id: "bot", agent: { run: 7, personId: "ann" } },
  ]);
});

test("what a newer peer sends is kept", () => {
  const newField = bytes(0xaa, 0x06, 2, 1, 2);
  const first = encoded(encodeEdit(anEdit));
  const back = decodeEdit(join(newField, first, bytes(0x98, 0x06, 5)));
  assert.ok(back.ok);
  assert.deepEqual(encoded(encodeEdit(back.value)), join(first, newField, bytes(0x98, 0x06, 5)));

  const change = join(bytes(10, 3, 0x4a, 1, 65), contentName);
  const newKind = decodeEditContent(change);
  assert.ok(newKind.ok);
  assert.equal(newKind.value.changes[0]?.kind.case, "unknown");
  assert.deepEqual(encoded(encodeEditContent(newKind.value)), change);

  const futureReason = bytes(26, 10, 10, 1, 99, 16, 1, 34, 3, 8, 0xe7, 0x07);
  const newReason = decodeServerMessage(futureReason);
  assert.ok(newReason.ok && newReason.value.kind.case === "answer");
  assert.deepEqual(newReason.value.kind.value.outcome, {
    case: "refused",
    value: { reason: 999, unknown: undefined },
  });
  assert.deepEqual(encoded(encodeServerMessage(newReason.value)), futureReason);
  assert.equal(isKnownRefusalReason(999), false);
  assert.equal(isKnownRefusalReason(RefusalReason.unknownKind), true);

  const known: ReadonlyArray<number> = Object.values(RefusalReason);
  const numbers = Array.from({ length: Math.max(...known) + 2 }, (_, number) => number);

  assert.deepEqual(numbers.filter(isKnownRefusalReason), known);
});

const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const client = join(bytes(10, 2), text("c1"));
const numbered = bytes(16, 1);
const digested = join(bytes(26, 32), digest);

const contentName = join(bytes(18, 7), text("history"), bytes(34, 16), new Uint8Array(16));

const reads: ReadonlyArray<readonly [string, Uint8Array, ReadRefusal]> = [
  ["nothing at all", bytes(), { reason: "missing", at: 0 }],
  ["no digest", join(client, numbered), { reason: "missing", at: 6 }],
  ["a digest of 31 bytes", join(client, bytes(26, 31), digest), { reason: "too_short", at: 5 }],
  ["a digest of 33 bytes", join(client, bytes(26, 33), digest), { reason: "too_long", at: 5 }],
  ["a field twice", join(client, client), { reason: "duplicate", at: 4 }],
  ["edit number 0", join(client, bytes(16, 0)), { reason: "out_of_range", at: 5 }],
  ["a number field with a length", join(client, bytes(18, 1, 1)), { reason: "wrong_type", at: 4 }],
  ["2^53", bytes(16, 128, 128, 128, 128, 128, 128, 128, 16), { reason: "number_too_large", at: 1 }],
  [
    "a varint of 11 bytes",
    bytes(16, ...Array<number>(10).fill(128), 1),
    { reason: "bad_varint", at: 1 },
  ],
  ["a varint that ends early", bytes(16, 128), { reason: "cut_short", at: 2 }],
  ["text that ends early", bytes(10, 5, 65), { reason: "cut_short", at: 1 }],
  ["text that is not UTF-8", bytes(10, 2, 0xc3, 0x28), { reason: "bad_text", at: 2 }],
  ["half a surrogate pair", bytes(10, 3, 0xed, 0xa0, 0x80), { reason: "bad_text", at: 2 }],
  ["field number 0", bytes(2, 0), { reason: "bad_key", at: 0 }],
  ["a group", bytes(0x5b, 0x5c), { reason: "bad_key", at: 0 }],
  [
    "65 bytes of client id",
    join(bytes(10, 65), text("x".repeat(65))),
    { reason: "too_long", at: 1 },
  ],
  [
    "4,077 changes",
    join(client, numbered, digested, bytes(...Array.from({ length: 4077 }, () => [34, 0]).flat())),
    { reason: "too_many", at: 8192 },
  ],
  ["more than 1 MiB", new Uint8Array(1_048_577), { reason: "message_too_large", at: 0 }],
];

for (const [what, data, refusal] of reads) {
  test(`reading refuses ${what}`, () => {
    assert.deepEqual(refusalOf(decodeEdit(data)), refusal);
  });
}

test("the largest exact number passes in both directions", () => {
  const largest = { ...anEdit, number: Number.MAX_SAFE_INTEGER };
  const back = decodeEdit(encoded(encodeEdit(largest)));
  assert.ok(back.ok);
  assert.equal(back.value.number, 9_007_199_254_740_991);
});

const writes: ReadonlyArray<readonly [string, Edit, WriteRefusal]> = [
  ["2^53", { ...anEdit, number: 2 ** 53 }, { reason: "out_of_range", field: "Edit.number" }],
  ["half a number", { ...anEdit, number: 1.5 }, { reason: "out_of_range", field: "Edit.number" }],
  ["no client id", { ...anEdit, clientId: "" }, { reason: "too_short", field: "Edit.clientId" }],
  [
    "22 long characters",
    { ...anEdit, clientId: "漢".repeat(22) },
    { reason: "too_long", field: "Edit.clientId" },
  ],
  [
    "half a surrogate pair",
    { ...anEdit, clientId: "\ud800" },
    { reason: "bad_text", field: "Edit.clientId" },
  ],
  [
    "a known field among the unknown",
    { ...anEdit, unknown: bytes(16, 1) },
    { reason: "bad_unknown", field: "Edit.unknown" },
  ],
  [
    "damaged unknown fields",
    { ...anEdit, unknown: bytes(0x98) },
    { reason: "bad_unknown", field: "Edit.unknown" },
  ],
  [
    "4,077 changes",
    {
      ...anEdit,
      changes: Array.from({ length: 4077 }, () => ({ kind: { case: "unknown" }, seenUpTo: 0 })),
    },
    { reason: "too_many", field: "Edit.changes" },
  ],
];

for (const [what, value, refusal] of writes) {
  test(`writing refuses ${what}`, () => {
    assert.deepEqual(refusalOf(encodeEdit(value)), refusal);
  });
}

test("reading refuses two different members of one oneof", () => {
  const flag = bytes(16, 1);
  const text = bytes(34, 1, 65);

  const value = (...members: ReadonlyArray<Uint8Array>): Uint8Array => {
    const kind = join(...members);
    const field = join(bytes(10, 1, 110, 18, kind.length), kind);
    const set = join(bytes(10, 1, 111, 18, field.length), field, bytes(26, 1, 116));
    const change = join(bytes(18, set.length), set);

    return join(bytes(10, change.length), change, contentName);
  };

  assert.ok(decodeEditContent(value(flag)).ok);
  assert.ok(decodeEditContent(value(text)).ok);
  assert.deepEqual(refusalOf(decodeEditContent(value(flag, text))), {
    reason: "duplicate",
    at: 16,
  });
});
