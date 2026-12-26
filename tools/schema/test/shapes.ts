import { editName } from "./values.ts";
import {
  type CoreInput,
  maxItems as coreItems,
  type OpenEdit,
  type Proposal,
} from "../../../packages/core/gen/core.ts";
import {
  type Change,
  type Edit,
  encodeEdit,
  type Field,
  itemsInEdit,
  maxItems,
  type Value,
} from "../../../proto/gen/v1.ts";
import { atTop } from "./tree.ts";
import { anyPass } from "./passes.ts";

const digest = new Uint8Array(32);
const nothing: Value = { kind: { case: "unknown" } };

const newer = Uint8Array.of(0xf8, 0x07, 1);

export const times = <T>(count: number, item: T): ReadonlyArray<T> =>
  Array.from({ length: count }, () => item);

const setText = (length: number, unknown?: Uint8Array): Change => ({
  kind: {
    case: "setField",
    value: {
      type: "t",
      objectId: "o",
      field: {
        name: "n",
        value: { kind: { case: "text", value: "x".repeat(length) }, unknown },
        unknown,
      },
      unknown,
    },
  },
  seenUpTo: 0,
  unknown,
});

const create = (fields: ReadonlyArray<Field>, unknown?: Uint8Array): Change => ({
  kind: { case: "create", value: { objectId: "o", type: "t", fields, ...atTop, unknown } },
  seenUpTo: 0,
  unknown,
});

const field = (length: number, unknown?: Uint8Array): Field => ({
  name: "n",
  value: { kind: { case: "text", value: "x".repeat(length) }, unknown },
  unknown,
});

export const editOf = (changes: ReadonlyArray<Change>, unknown?: Uint8Array): Edit => ({
  clientId: "c",
  number: 1,
  digest,
  changes,
  run: 0,
  countsIn: "",
  ...editName,
  unknown,
});

/** Five objects with every item that one edit may have. */
export const mostItems = (one: Field, unknown?: Uint8Array): Edit =>
  editOf([
    ...times(4, create(times(1014, one), unknown)),
    create(times(maxItems.edit - 5 - 4 * 1014, one), unknown),
  ]);

type NamedEdit = readonly [what: string, edit: Edit];

/** Blood gives a text of 4,097 bytes a block of 8 KiB. */
export const unluckyTexts = editOf(times(250, setText(4097)));

export const longTexts = editOf(times(15, setText(65_500)));

/** Edits up to the limits that take very different memory once they are read. */
export const edits: ReadonlyArray<NamedEdit> = [
  ["15 long texts", longTexts],
  ["250 texts of 4,097 bytes", unluckyTexts],
  ["4,076 texts of 200 bytes", editOf(times(4076, setText(200)))],
  ["4,076 texts, with a newer field everywhere", editOf(times(4076, setText(190, newer)))],
  ["4,076 empty changes", editOf(times(4076, { kind: { case: "unknown" }, seenUpTo: 0 }))],
  ["4,071 empty fields", mostItems({ name: "n", value: nothing })],
  ["4,071 texts of 200 bytes", mostItems(field(200))],
  ["4,071 texts, with a newer field everywhere", mostItems(field(200, newer), newer)],
  [
    "524,000 newer fields",
    editOf(
      [],
      Uint8Array.from({ length: 1_048_000 }, (_, index) => (index % 2 === 0 ? 120 : 1)),
    ),
  ],
];

/** Edits that a group can have very many of. */
export const smallEdits: ReadonlyArray<NamedEdit> = [
  ["one text of 1 byte", editOf([setText(1)])],
  ["one text of 500 bytes", editOf([setText(500)])],
  ["one text of 560 bytes, with a newer field everywhere", editOf([setText(560, newer)], newer)],
  ["one object with one field", editOf([create([field(1)])])],
  [
    "one object with one field, with a newer field everywhere",
    editOf([create([field(840, newer)], newer)], newer),
  ],
  ["two texts", editOf(times(2, setText(400)))],
  ["five texts", editOf(times(5, setText(300)))],
  ["no changes", editOf([])],
  ["no changes and 260 newer bytes", editOf([], new Uint8Array(260).fill(120))],
];

const proposalOf = (edit: Edit): Proposal => ({
  sender: { id: "a" },
  oldestOpenEdit: 1,
  edit,
  ...anyPass,
});

const openEditOf = ({ can: _, passPosition: __, ...rest }: Proposal): OpenEdit => rest;

const inputWith = (kind: "decide" | "preview", proposals: ReadonlyArray<Proposal>): CoreInput =>
  kind === "decide"
    ? { kind: { case: kind, value: { proposals, savedAt: 1, heldIds: [] } } }
    : { kind: { case: kind, value: { proposals: proposals.map(openEditOf) } } };

export const groupOf = (kind: "decide" | "preview", all: ReadonlyArray<Edit>): CoreInput =>
  inputWith(kind, all.map(proposalOf));

const LARGEST_INPUT = 33_554_000;

const sizeOf = (value: Edit): number => {
  const written = encodeEdit(value);

  if (!written.ok) {
    throw new Error(written.refusal.reason);
  }

  return written.bytes.length;
};

/**
 * The input that takes the most memory in the core. Every item has as many blocks of its own as it
 * can: a text of 25 bytes is just too long to lie in the item. The changes are just past a power of
 * two, so half of their list is empty. Texts just past 4 KiB fill the rest of the input.
 */
export const heaviest = (kind: "decide" | "preview"): CoreInput => {
  const id = "x".repeat(25);

  const change: Change = {
    kind: {
      case: "setField",
      value: {
        type: "t",
        objectId: id,
        field: {
          name: id,
          value: { kind: { case: "text", value: id }, unknown: newer },
          unknown: newer,
        },
        unknown: newer,
      },
    },
    seenUpTo: 0,
    unknown: newer,
  };

  const small: Proposal = {
    sender: { id, agent: { personId: id, unknown: newer }, unknown: newer },
    oldestOpenEdit: 1,
    edit: { ...editOf(times(kind === "decide" ? 2049 : 1, change), newer), clientId: id },
    ...anyPass,
    unknown: newer,
  };

  const long = proposalOf(unluckyTexts);
  const smallSize = sizeOf(small.edit) + 128;
  const longSize = sizeOf(long.edit) + 64;
  const items = 1 + itemsInEdit(small.edit);
  let count = Math.floor(coreItems.coreInput / items);
  let rest = Math.floor((LARGEST_INPUT - count * smallSize) / longSize);

  while (count * items + rest * 251 > coreItems.coreInput) {
    count -= 1;
    rest = Math.floor((LARGEST_INPUT - count * smallSize) / longSize);
  }

  return inputWith(kind, [...times(rest, long), ...times(count, small)]);
};

/** As many copies of the edit as one input can hold. */
export const inputOf = (kind: "decide" | "preview", value: Edit): CoreInput => {
  const count = Math.min(
    Math.floor(LARGEST_INPUT / (sizeOf(value) + 48)),
    Math.floor(coreItems.coreInput / (1 + itemsInEdit(value))),
    kind === "decide" ? 256 : 100_000,
  );

  return groupOf(kind, times(count, value));
};
