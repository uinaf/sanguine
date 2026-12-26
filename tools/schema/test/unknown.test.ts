import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  type CoreInput,
  decodeCoreInput,
  encodeCoreInput,
  hasUnknownCoreInput,
  type Proposal,
} from "../../../packages/core/gen/core.ts";
import {
  type Author,
  type Change,
  decodeEntry,
  type Edit,
  encodeEntry,
  type Entry,
  type Field,
  hasUnknownEdit,
  hasUnknownKindEntry,
  type StoredChange,
  type Value,
} from "../../../proto/gen/v1.ts";
import { slotsOf } from "../src/layout.ts";
import type { FieldType, Message } from "../src/model.ts";
import { camel } from "../src/names.ts";
import { below, seeded } from "./random.ts";
import { rootOf, roots } from "./roots.ts";
import {
  editName,
  asItems,
  asPlain,
  makeMessage,
  messageOf,
  places,
  type Plain,
  type PlainValue,
} from "./values.ts";
import { schema } from "./schema.ts";
import { atTop } from "./tree.ts";
import { anyPass } from "./passes.ts";

const bytes = (...values: ReadonlyArray<number>): Uint8Array => Uint8Array.from(values);
const newField = bytes(0xf8, 0x07, 1);
const digest = new Uint8Array(32);
const author: Author = { id: "a" };
const field: Field = { name: "n", value: { kind: { case: "whole", value: 1 } } };

const editWith = (change: Change, unknown?: Uint8Array): Edit => ({
  clientId: "c",
  number: 1,
  digest,
  changes: [change],
  run: 0,
  countsIn: "",
  ...editName,
  unknown,
});

const plainChange: Change = {
  kind: { case: "setField", value: { type: "t", objectId: "o", field } },
  seenUpTo: 0,
};

const read = (input: CoreInput): CoreInput => {
  const written = encodeCoreInput(input);
  assert.ok(written.ok);
  const back = decodeCoreInput(written.bytes);
  assert.ok(back.ok);

  return back.value;
};

const decide = (edit: Edit, more: Partial<Proposal> = {}): CoreInput => ({
  kind: {
    case: "decide",
    value: {
      proposals: [{ sender: author, oldestOpenEdit: 1, edit, ...anyPass, ...more }],
      savedAt: 1,
      heldIds: [],
    },
  },
});

const unknownEdits: ReadonlyArray<readonly [string, Edit]> = [
  ["a field of the edit", editWith(plainChange, newField)],
  ["a field of a change", editWith({ ...plainChange, unknown: newField })],
  [
    "a kind of change",
    editWith({ kind: { case: "unknown" }, seenUpTo: 0, unknown: bytes(0x4a, 0) }),
  ],
  [
    "a field of an object field",
    editWith({
      kind: {
        case: "setField",
        value: { type: "t", objectId: "o", field: { ...field, unknown: newField } },
      },
      seenUpTo: 0,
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
          ...atTop,
          fields: [{ name: "n", value: { kind: { case: "unknown" }, unknown: bytes(0x4a, 0) } }],
        },
      },
      seenUpTo: 0,
    }),
  ],
  ["a kind of request", { ...editWith(plainChange), request: { kind: { case: "unknown" } } }],
  [
    "a reason to end a run",
    {
      ...editWith(plainChange),
      request: { kind: { case: "endRun", value: { run: 1, reason: 9 } } },
    },
  ],
];

test("an edit without unknown parts has none", () => {
  const edit = editWith(plainChange);
  assert.equal(hasUnknownEdit(edit), false);
  assert.equal(hasUnknownCoreInput(read(decide(edit))), false);
});

for (const [what, edit] of unknownEdits) {
  test(`${what} is unknown in the edit and not in the input around it`, () => {
    const input = read(decide(edit));
    assert.equal(hasUnknownCoreInput(input), false);
    assert.ok(input.kind.case === "decide");
    const [proposal] = input.kind.value.proposals;
    assert.ok(proposal !== undefined);
    assert.equal(hasUnknownEdit(proposal.edit), true);
  });
}

const unknownInputs: ReadonlyArray<readonly [string, CoreInput]> = [
  ["a kind of input", { kind: { case: "unknown" }, unknown: bytes(0x7a, 0) }],
  ["no kind of input", { kind: { case: "unknown" } }],
  ["a field of the input", { ...decide(editWith(plainChange)), unknown: newField }],
  ["a field of a proposal", decide(editWith(plainChange), { unknown: newField })],
  [
    "a field of a sender",
    decide(editWith(plainChange), { sender: { id: "a", unknown: newField } }),
  ],
  ["a copy", { kind: { case: "read", value: { copy: 9, page: 0 } } }],
  ["a drop reason", { kind: { case: "dropped", value: { head: 1, reason: 9 } } }],
];

for (const [what, input] of unknownInputs) {
  test(`${what} is unknown in the input`, () => {
    assert.equal(hasUnknownCoreInput(read(input)), true);
  });
}

const storedChange = (value: Value, unknown?: Uint8Array): StoredChange => ({
  kind: {
    case: "fieldSet",
    value: {
      objectId: "o",
      field: { name: "n", value },
      replaced: { kind: { case: "nothing", value: {} } },
      replacedWriter: 0,
    },
  },
  unknown,
});

const throughLoad = (stored: StoredChange): Entry => {
  const written = encodeEntry({
    format: 4,
    writers: [author],
    savedAt: 1,
    kind: {
      case: "edit",
      value: { clientId: "c", number: 1, digest, oldestOpenEdit: 1, changes: [stored] },
    },
  });

  assert.ok(written.ok);
  const load = read({ kind: { case: "load", value: { after: 0, entries: [written.bytes] } } });
  assert.equal(hasUnknownCoreInput(load), false);
  const back = decodeEntry(written.bytes);
  assert.ok(back.ok);

  return back.value;
};

test("an entry can have an unknown field and still no unknown kind", () => {
  const whole: Value = { kind: { case: "whole", value: 1 } };

  const newerField = throughLoad(storedChange(whole, newField));
  assert.deepEqual(newerField, throughLoad(storedChange(whole)));
  assert.equal(hasUnknownKindEntry(newerField), false);

  const newerValue = storedChange({ kind: { case: "unknown" }, unknown: bytes(0x4a, 0) });
  assert.equal(hasUnknownKindEntry(throughLoad(newerValue)), true);
  const newerChange: StoredChange = { kind: { case: "unknown" }, unknown: bytes(0x4a, 0) };
  assert.equal(hasUnknownKindEntry(throughLoad(newerChange)), true);
});

const isInEnum = (name: string, wanted: number): boolean =>
  schema.enums
    .find((candidate) => candidate.name === name)
    ?.values.some(({ number }) => number === wanted) ?? false;

const expected = (message: Message, value: Plain, onlyKinds: boolean): boolean => {
  const inValue = (type: FieldType, item: PlainValue): boolean => {
    if (type.kind === "enum") {
      return !isInEnum(type.name, Number(item));
    }

    if (type.kind !== "message" || type.name === "Edit" || item === undefined) {
      return false;
    }

    return expected(messageOf(schema, type.name), asPlain(item), onlyKinds);
  };

  return (
    (!onlyKinds && value["unknown"] !== undefined) ||
    slotsOf(message).some((slot) => {
      if (slot.kind === "oneof") {
        const chosen = asPlain(value[camel(slot.oneof.name)]);
        const member = slot.members.find(({ name }) => camel(name) === chosen["case"]);

        return member === undefined || inValue(member.type, chosen["value"]);
      }

      const found = value[camel(slot.field.name)];
      const items = slot.field.maxCount === undefined ? [found] : asItems(found);

      return items.some((item) => inValue(slot.field.type, item));
    })
  );
};

for (const [name, { recode, encode }] of roots) {
  const message = messageOf(schema, name);

  const what = message.dropsUnknown
    ? "unknown kinds are found wherever they are"
    : "unknown parts are found wherever they are";

  test(`${name}: ${what}`, () => {
    const random = seeded(26);
    const seen = new Set<string>();

    for (let round = 0; round < 2000; round += 1) {
      const { value } = makeMessage(schema, message, random);

      if (random() < 0.5) {
        const all = places(schema, message, value);
        const place = all[below(random, all.length)];
        assert.ok(place !== undefined);
        place["unknown"] = newField;
      }

      const written = encode(value);
      assert.ok(written.ok);
      const back = recode(written.bytes);
      assert.ok(back.ok);
      const kinds = expected(message, value, true);
      const wanted = message.dropsUnknown ? [kinds] : [kinds, expected(message, value, false)];

      const found = message.dropsUnknown
        ? [back.hasUnknownKind]
        : [back.hasUnknownKind, back.hasUnknown];

      assert.deepEqual(found, wanted, `round ${round}`);
      seen.add(wanted.join());
    }

    assert.ok(seen.size > 1);
  });
}

test("Entry: unknown fields are dropped at every depth, and nothing else is", () => {
  const { recode, encode } = rootOf("Entry");
  const random = seeded(27);
  const message = messageOf(schema, "Entry");

  for (let round = 0; round < 500; round += 1) {
    const { value } = makeMessage(schema, message, random);
    const clean = encode(value);
    assert.ok(clean.ok);

    for (const place of places(schema, message, value)) {
      place["unknown"] = newField;
      const written = encode(value);
      assert.ok(written.ok);
      assert.ok(written.bytes.length > clean.bytes.length);
      assert.deepEqual(recode(written.bytes), recode(clean.bytes), `round ${round}`);
      place["unknown"] = undefined;
    }
  }
});
