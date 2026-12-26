import {
  type CoreInput,
  encodeCoreInput,
  itemsInCoreInput,
  maxBytes as coreBytes,
  maxItems as coreItems,
} from "../../../packages/core/gen/core.ts";
import {
  type Author,
  type Edit,
  encodeClientMessage,
  type Encoded,
  encodeEntry,
  type Entry,
  itemsInEdit,
  itemsInEntry,
  maxBytes,
  maxItems,
  type StoredChange,
  type Value,
} from "../../../proto/gen/v1.ts";
import type { Blood } from "./blood.ts";
import { largestUndo } from "./entries.ts";
import { edits, heaviest, inputOf, smallEdits, times } from "./shapes.ts";

export const MEBIBYTE = 1_048_576;

const EMPTY = 2 * MEBIBYTE;

/** What the comments in the schema promise, in bytes for each item and in MiB for the whole. */
export const PER_ITEM = { edit: 1384, coreInput: 2218, entry: 1536 };
export const PEAK = { clientMessage: 8, coreInput: 310, entry: 44, load: 158 };

const rule = (bytes: number, items: number, perItem: number): number => 3 * bytes + perItem * items;

const besideInput = (bytes: number, items: number): number =>
  rule(bytes, items, PER_ITEM.entry) - bytes;

/**
 * The most that the rules allow for the largest message, in bytes. The bytes of an entry are part of
 * the input, so a load counts only the rest of the largest one.
 */
export const most = {
  coreInput: EMPTY + rule(coreBytes.coreInput, coreItems.coreInput, PER_ITEM.coreInput),
  entry: EMPTY + rule(maxBytes.entry, maxItems.entry, PER_ITEM.entry),
  load: (entries: number): number =>
    EMPTY +
    rule(coreBytes.coreInput, entries, PER_ITEM.coreInput) +
    besideInput(maxBytes.entry, maxItems.entry),
};

export interface Made {
  readonly bytes: Uint8Array;
  readonly items: number;
  /** The most that the rule allows for it, in bytes. */
  readonly allowed: number;
  /** Reads all of it, or throws. */
  readonly read: (blood: Blood) => void;
}

export interface Heavy {
  readonly what: string;
  readonly peak: keyof typeof PEAK;
  readonly make: () => Made;
}

const bytesOf = (written: Encoded): Uint8Array => {
  if (!written.ok) {
    throw new Error(`cannot write it: ${written.refusal.reason} ${written.refusal.field}`);
  }

  return written.bytes;
};

const message = (root: string, written: Encoded, items: number, perItem: number): Made => {
  const bytes = bytesOf(written);

  return {
    bytes,
    items,
    allowed: EMPTY + rule(bytes.length, items, perItem),
    read: (blood) => {
      const answer = blood.read(root, bytes);

      if (answer.kind !== "value") {
        throw new Error(`Blood refused ${root}: ${JSON.stringify(answer)}`);
      }
    },
  };
};

export const load = (list: ReadonlyArray<Entry>): Made => {
  const written = new Map([...new Set(list)].map((entry) => [entry, bytesOf(encodeEntry(entry))]));
  const entries = list.flatMap((entry) => written.get(entry) ?? []);
  const bytes = bytesOf(encodeCoreInput({ kind: { case: "load", value: { after: 0, entries } } }));

  const beside = [...written].map(([entry, { length }]) =>
    besideInput(length, itemsInEntry(entry)),
  );

  return {
    bytes,
    items: list.length,
    allowed: EMPTY + rule(bytes.length, list.length, PER_ITEM.coreInput) + Math.max(...beside),
    read: (blood) => {
      const count = blood.load(bytes, false);

      if (count !== list.length) {
        throw new Error(`Blood read ${count} of ${list.length} entries`);
      }
    },
  };
};

const text = (length: number): Value => ({ kind: { case: "text", value: "x".repeat(length) } });

const replace = (id: string, length: number, unknown?: Uint8Array): StoredChange => ({
  kind: {
    case: "fieldSet",
    value: {
      objectId: id,
      field: { name: id, value: { ...text(length), unknown }, unknown },
      replaced: { ...text(length), unknown },
      replacedWriter: 1,
      unknown,
    },
  },
  unknown,
});

const entryOf = (
  changes: ReadonlyArray<StoredChange>,
  writers: ReadonlyArray<Author> = [{ id: "a" }],
): Entry => ({
  format: 5,
  writers,
  savedAt: 1,
  kind: {
    case: "edit",
    value: { clientId: "c", number: 1, digest: new Uint8Array(32), oldestOpenEdit: 1, changes },
  },
});

const newer = Uint8Array.of(0xf0, 0x01, 1);

const LONG_ID = "x".repeat(25);

const agent: Author = {
  id: LONG_ID,
  agent: { run: 1, personId: LONG_ID, unknown: newer },
  unknown: newer,
};

export const heaviestEntry = entryOf(
  [...times(1609, replace(LONG_ID, 25)), ...times(440, replace("o", 4097))],
  times(2049, agent),
);

const smallEntry = entryOf([replace("o", 1498)]);
const emptyChanges = entryOf(times(4076, { kind: { case: "unknown" } }));

const entries: ReadonlyArray<readonly [string, Entry]> = [
  ["heaviest", heaviestEntry],
  ["32 changes with two long texts", entryOf(times(32, replace("o", 65_000)))],
  ["127 changes with two texts of 16,385 bytes", entryOf(times(127, replace("o", 16_385)))],
  ["4,076 small changes", entryOf(times(4076, replace(LONG_ID, 25)))],
  ["4,076 empty changes", emptyChanges],
  [
    "4,077 writers and 4,076 small changes",
    entryOf(times(4076, replace("o", 1)), times(4077, agent)),
  ],
  ["an undo with the most items", largestUndo()],
  ["1,025 changes with newer fields everywhere", entryOf(times(1025, replace("o", 1, newer)))],
  ["2,049 changes with newer fields everywhere", entryOf(times(2049, replace("o", 25, newer)))],
  ["4 MiB of newer fields", { ...entryOf([]), unknown: new Uint8Array(4_194_000).fill(120) }],
];

const loads: ReadonlyArray<readonly [string, ReadonlyArray<Entry>]> = [
  ["the heaviest entry and 8,175 small ones", [heaviestEntry, ...times(8175, smallEntry)]],
  ["8,175 small entries and the heaviest one", [...times(8175, smallEntry), heaviestEntry]],
  ["3 of the heaviest entry", times(3, heaviestEntry)],
  ["10,000 small entries", times(10_000, smallEntry)],
  ["4,000 entries of 4,076 empty changes", times(4000, emptyChanges)],
];

const client = ([what, value]: readonly [string, Edit]): Heavy => ({
  what: `ClientMessage, ${what}`,
  peak: "clientMessage",
  make: () =>
    message(
      "ClientMessage",
      encodeClientMessage({ oldestOpenEdit: 1, kind: { case: "edit", value } }),
      itemsInEdit(value),
      PER_ITEM.edit,
    ),
});

const core = (what: string, input: () => CoreInput): Heavy => ({
  what: `CoreInput, ${what}`,
  peak: "coreInput",
  make: () => {
    const value = input();

    return message(
      "CoreInput",
      encodeCoreInput(value),
      itemsInCoreInput(value),
      PER_ITEM.coreInput,
    );
  },
});

/**
 * What takes the most memory to read. The heaviest entry is made like `heaviest`: a list just past a
 * power of two, and texts just past 4 KiB. A small entry is just past 3 KiB and gets 4 KiB.
 */
export const heavy: ReadonlyArray<Heavy> = [
  ...edits.map(client),
  ...(["decide", "preview"] as const).flatMap((kind) => [
    core(`heaviest ${kind}`, () => heaviest(kind)),
    ...[...edits, ...smallEdits].map(([what, edit]) =>
      core(`${kind}, ${what}`, () => inputOf(kind, edit)),
    ),
  ]),
  core("32 MiB of newer fields", () => ({
    kind: { case: "read", value: { copy: 1, page: 0 } },
    unknown: new Uint8Array(33_000_000).map((_, at) => (at % 2 === 0 ? 120 : 1)),
  })),
  ...entries.map(([what, entry]): Heavy => ({
    what: `Entry, ${what}`,
    peak: "entry",
    make: () => message("Entry", encodeEntry(entry), itemsInEntry(entry), PER_ITEM.entry),
  })),
  ...loads.map(([what, list]): Heavy => ({
    what: `load, ${what}`,
    peak: "load",
    make: () => load(list),
  })),
];
