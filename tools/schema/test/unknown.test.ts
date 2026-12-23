import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import * as v1 from "../../../proto/gen/v1.ts";
import { slotsOf } from "../src/layout.ts";
import { type FieldType, type Message, readSchema } from "../src/model.ts";
import { camel } from "../src/names.ts";
import { below, seeded } from "./random.ts";
import { roots } from "./roots.ts";
import { makeMessage, messageOf, type Plain } from "./values.ts";

const schema = readSchema(
  readFileSync(resolve(import.meta.dirname, "../../../proto/v1/sanguine.proto"), "utf8"),
);

const bytes = (...values: readonly number[]): Uint8Array => Uint8Array.from(values);
const newField = bytes(0xf8, 0x07, 1);
const digest = new Uint8Array(32);
const author: v1.Author = { id: "a" };
const field: v1.Field = { name: "n", value: { kind: { case: "whole", value: 1 } } };

const editWith = (change: v1.Change, unknown?: Uint8Array): v1.Edit => ({
  clientId: "c",
  number: 1,
  digest,
  changes: [change],
  unknown,
});
const plainChange: v1.Change = { kind: { case: "setField", value: { objectId: "o", field } } };

const read = (input: v1.CoreInput): v1.CoreInput => {
  const written = v1.encodeCoreInput(input);
  assert.ok(written.ok);
  const back = v1.decodeCoreInput(written.bytes);
  assert.ok(back.ok);

  return back.value;
};
const decide = (edit: v1.Edit, more: Partial<v1.Proposal> = {}): v1.CoreInput => ({
  kind: {
    case: "decide",
    value: { proposals: [{ author, oldestOpenEdit: 1, edit, ...more }] },
  },
});

const unknownEdits: readonly (readonly [string, v1.Edit])[] = [
  ["a field of the edit", editWith(plainChange, newField)],
  ["a field of a change", editWith({ ...plainChange, unknown: newField })],
  ["a kind of change", editWith({ kind: { case: "unknown" }, unknown: bytes(0x4a, 0) })],
  [
    "a field of an object field",
    editWith({
      kind: {
        case: "setField",
        value: { objectId: "o", field: { ...field, unknown: newField } },
      },
    }),
  ],
  [
    "a kind of value",
    editWith({
      kind: {
        case: "create",
        value: {
          objectId: "o",
          type: "t",
          fields: [{ name: "n", value: { kind: { case: "unknown" }, unknown: bytes(0x4a, 0) } }],
        },
      },
    }),
  ],
];

test("an edit without unknown parts has none", () => {
  const edit = editWith(plainChange);
  assert.equal(v1.hasUnknownEdit(edit), false);
  assert.equal(v1.hasUnknownCoreInput(read(decide(edit))), false);
});

for (const [what, edit] of unknownEdits) {
  test(`${what} is unknown in the edit and not in the input around it`, () => {
    const input = read(decide(edit));
    assert.equal(v1.hasUnknownCoreInput(input), false);
    assert.ok(input.kind.case === "decide");
    const [proposal] = input.kind.value.proposals;
    assert.ok(proposal !== undefined);
    assert.equal(v1.hasUnknownEdit(proposal.edit), true);
  });
}

const unknownInputs: readonly (readonly [string, v1.CoreInput])[] = [
  ["a kind of input", { kind: { case: "unknown" }, unknown: bytes(0x4a, 0) }],
  ["no kind of input", { kind: { case: "unknown" } }],
  ["a field of the input", { ...decide(editWith(plainChange)), unknown: newField }],
  ["a field of a proposal", decide(editWith(plainChange), { unknown: newField })],
  [
    "a field of an author",
    decide(editWith(plainChange), { author: { id: "a", unknown: newField } }),
  ],
  ["a copy", { kind: { case: "read", value: { copy: 9, page: 0 } } }],
  ["a drop reason", { kind: { case: "dropped", value: { head: 1, reason: 9 } } }],
];

for (const [what, input] of unknownInputs) {
  test(`${what} is unknown in the input`, () => {
    assert.equal(v1.hasUnknownCoreInput(read(input)), true);
  });
}

test("an entry can have an unknown field and still no unknown kind", () => {
  const change = (value: v1.Value, unknown?: Uint8Array): v1.StoredChange => ({
    kind: {
      case: "fieldSet",
      value: {
        objectId: "o",
        field: { name: "n", value },
        replaced: { kind: { case: "nothing", value: {} } },
        replacedWriter: undefined,
      },
    },
    unknown,
  });
  const entry = (stored: v1.StoredChange): v1.Entry => {
    const written = v1.encodeEntry({
      format: 1,
      author,
      clientId: "c",
      editNumber: 1,
      digest,
      changes: [stored],
    });
    assert.ok(written.ok);
    const load = read({ kind: { case: "load", value: { after: 0, entries: [written.bytes] } } });
    assert.equal(v1.hasUnknownCoreInput(load), false);
    const back = v1.decodeEntry(written.bytes);
    assert.ok(back.ok);

    return back.value;
  };
  const whole: v1.Value = { kind: { case: "whole", value: 1 } };

  const newerField = entry(change(whole, newField));
  assert.equal(v1.hasUnknownEntry(newerField), true);
  assert.equal(v1.hasUnknownKindEntry(newerField), false);

  const newerValue = change({ kind: { case: "unknown" }, unknown: bytes(0x4a, 0) });
  assert.equal(v1.hasUnknownKindEntry(entry(newerValue)), true);
  const newerChange: v1.StoredChange = { kind: { case: "unknown" }, unknown: bytes(0x4a, 0) };
  assert.equal(v1.hasUnknownKindEntry(entry(newerChange)), true);
});

const enumSize = (name: string): number =>
  schema.enums.find((candidate) => candidate.name === name)?.values.length ?? 0;

const expected = (message: Message, value: Plain, onlyKinds: boolean): boolean => {
  const inValue = (type: FieldType, item: unknown): boolean => {
    if (type.kind === "enum") return Number(item) >= enumSize(type.name);
    if (type.kind !== "message" || type.name === "Edit" || item === undefined) return false;

    return expected(messageOf(schema, type.name), item as Plain, onlyKinds);
  };

  return (
    (!onlyKinds && value["unknown"] !== undefined) ||
    slotsOf(message).some((slot) => {
      if (slot.kind === "oneof") {
        const chosen = value[camel(slot.oneof.name)] as Plain;
        const member = slot.members.find(({ name }) => camel(name) === chosen["case"]);

        return member === undefined || inValue(member.type, chosen["value"]);
      }

      const found = value[camel(slot.field.name)];
      const items = slot.field.maxCount === undefined ? [found] : (found as readonly unknown[]);

      return items.some((item) => inValue(slot.field.type, item));
    })
  );
};

const places = (message: Message, value: Plain): readonly Plain[] => [
  value,
  ...slotsOf(message).flatMap((slot) => {
    const chosen = slot.kind === "oneof" ? (value[camel(slot.oneof.name)] as Plain) : undefined;
    const field =
      slot.kind === "oneof"
        ? slot.members.find(({ name }) => camel(name) === chosen?.["case"])
        : slot.field;

    if (field?.type.kind !== "message") return [];

    const child = messageOf(schema, field.type.name);
    const found = chosen === undefined ? value[camel(field.name)] : chosen["value"];
    const items = field.maxCount === undefined ? [found] : (found as readonly unknown[]);

    return items.flatMap((item) => (item === undefined ? [] : places(child, item as Plain)));
  }),
];

for (const [name, { recode, encode }] of roots) {
  test(`${name}: unknown parts are found wherever they are`, () => {
    const random = seeded(26);
    const message = messageOf(schema, name);
    const seen = new Set<string>();

    for (let round = 0; round < 2_000; round += 1) {
      const { value } = makeMessage(schema, message, random);

      if (random() < 0.5) {
        const all = places(message, value);
        const place = all[below(random, all.length)];
        assert.ok(place !== undefined);
        place["unknown"] = newField;
      }

      const written = encode(value);
      assert.ok(written.ok);
      const back = recode(written.bytes);
      assert.ok(back.ok);
      const wanted = [expected(message, value, false), expected(message, value, true)];
      assert.deepEqual([back.hasUnknown, back.hasUnknownKind], wanted, `round ${round}`);
      seen.add(wanted.join());
    }

    assert.ok(seen.size > 1);
  });
}
