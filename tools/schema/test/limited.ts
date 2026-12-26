import { editName } from "./values.ts";
import assert from "node:assert/strict";
import type { CoreInput, CoreOutput } from "../../../packages/core/gen/core.ts";
import type {
  ClientMessage,
  Edit,
  EditContent,
  Entry,
  ServerMessage,
  SnapshotPart,
  WriteRefusal,
} from "../../../proto/gen/v1.ts";
import { anyPass } from "./passes.ts";

const PAD_HEAD = 7;

/** A field that the schema does not have, of exactly this many bytes. */
export const pad = (size: number): Uint8Array => {
  assert.ok(size >= PAD_HEAD);
  const out = new Uint8Array(size);
  let rest = size - PAD_HEAD;
  out.set([0xfa, 0x07]);

  for (let index = 2; index < PAD_HEAD; index += 1) {
    out[index] = (rest % 128) + (index < PAD_HEAD - 1 ? 128 : 0);
    rest = Math.floor(rest / 128);
  }

  return out;
};

const digest = new Uint8Array(32);
const author = { id: "a" };
const edit = { clientId: "c", number: 1, digest, changes: [], run: 0, countsIn: "", ...editName };

const noChanges = {
  number: 1,
  whole: false,
  objects: [],
  removedIds: [],
  more: false,
  writers: [],
};

const noItems = {
  ...{ format: 3, forgottenRun: 0 },
  position: 0,
  number: 0,
  more: false,
  writers: [],
  objects: [],
  deletedIds: [],
  clients: [],
  runs: [],
  lastStops: [],
  accessEnds: [],
};

const entry = {
  format: 4,
  writers: [author],
  savedAt: 1,
  kind: {
    case: "edit",
    value: { clientId: "c", number: 1, digest, oldestOpenEdit: 1, changes: [] },
  },
} as const;

export type RootMessage =
  | ClientMessage
  | CoreInput
  | CoreOutput
  | Edit
  | EditContent
  | Entry
  | ServerMessage
  | SnapshotPart;

export interface Limited {
  readonly message: string;
  readonly within: string;
  /** The message that is written and read. */
  readonly root: string;
  readonly limit: number;
  readonly value: (unknown: Uint8Array) => RootMessage;
  readonly tooLong: WriteRefusal;
}

const alone = (message: string, limit: number, value: Limited["value"]): Limited => ({
  message,
  within: "itself",
  root: message,
  limit,
  value,
  tooLong: { reason: "message_too_large", field: message },
});

const nested = (
  message: string,
  within: string,
  root: string,
  limit: number,
  field: string,
  value: Limited["value"],
): Limited => ({
  message,
  within,
  root,
  limit,
  value,
  tooLong: { reason: "too_long", field },
});

export const limited: ReadonlyArray<Limited> = [
  alone("Edit", 1_048_576, (unknown): Edit => ({ ...edit, unknown })),
  alone("EditContent", 1_048_576, (unknown): EditContent => ({
    changes: [],
    run: 0,
    countsIn: "",
    ...editName,
    unknown,
  })),
  alone("Entry", 4_194_304, (unknown): Entry => ({ ...entry, unknown })),
  alone("SnapshotPart", 262_144, (unknown): SnapshotPart => ({ ...noItems, unknown })),
  alone("CoreInput", 33_555_456, (unknown): CoreInput => ({
    kind: { case: "unknown" },
    unknown,
  })),
  alone("CoreOutput", 301_989_888, (unknown): CoreOutput => ({
    kind: { case: "unknown" },
    unknown,
  })),
  alone("ClientMessage", 1_052_672, (unknown): ClientMessage => ({
    oldestOpenEdit: 1,
    kind: { case: "unknown" },
    unknown,
  })),
  alone("ServerMessage", 16_777_216, (unknown): ServerMessage => ({
    kind: { case: "unknown" },
    unknown,
  })),
  nested("Edit", "Proposal", "CoreInput", 1_048_576, "Proposal.edit", (unknown): CoreInput => ({
    kind: {
      case: "decide",
      value: {
        proposals: [{ sender: author, oldestOpenEdit: 1, edit: { ...edit, unknown }, ...anyPass }],
        savedAt: 1,
        heldIds: [],
      },
    },
  })),
  nested("Edit", "OpenEdit", "CoreInput", 1_048_576, "OpenEdit.edit", (unknown): CoreInput => ({
    kind: {
      case: "preview",
      value: { proposals: [{ sender: author, oldestOpenEdit: 1, edit: { ...edit, unknown } }] },
    },
  })),
  nested(
    "Edit",
    "ClientMessage",
    "ClientMessage",
    1_048_576,
    "ClientMessage.edit",
    (unknown): ClientMessage => ({
      oldestOpenEdit: 1,
      kind: { case: "edit", value: { ...edit, unknown } },
    }),
  ),
  nested(
    "ShowOpenEdits",
    "CoreInput",
    "CoreInput",
    33_554_432,
    "CoreInput.preview",
    (unknown): CoreInput => ({ kind: { case: "preview", value: { proposals: [], unknown } } }),
  ),
  nested(
    "View",
    "CoreOutput",
    "CoreOutput",
    4_194_304,
    "CoreOutput.view",
    (unknown): CoreOutput => ({
      kind: {
        case: "view",
        value: {
          head: 0,
          objects: [],
          deletedIds: [],
          clients: [],
          more: false,
          writers: [],
          unknown,
        },
      },
    }),
  ),
  nested(
    "Shown",
    "CoreOutput",
    "CoreOutput",
    4_194_304,
    "CoreOutput.shown",
    (unknown): CoreOutput => ({
      kind: { case: "shown", value: { objects: [], more: false, writers: [], unknown } },
    }),
  ),
  nested(
    "AccessEnds",
    "CoreOutput",
    "CoreOutput",
    4_194_304,
    "CoreOutput.accessEnds",
    (unknown): CoreOutput => ({
      kind: { case: "accessEnds", value: { ends: [], more: false, unknown } },
    }),
  ),
  nested(
    "Changes",
    "CoreOutput",
    "CoreOutput",
    4_194_304,
    "CoreOutput.changes",
    (unknown): CoreOutput => ({
      kind: { case: "changes", value: { ...noChanges, unknown } },
    }),
  ),
];

const emptySizes = new Map([
  ["Edit", 66],
  ["EditContent", 27],
  ["Entry", 52],
  ["SnapshotPart", 2],
  ["Changes", 2],
  ["ClientMessage", 2],
]);

/** Encoded size of the message without padding. */
export const emptySize = (message: string): number => emptySizes.get(message) ?? 0;

const oneMore = (data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(data.length + 1);
  out.set(data);

  return out;
};

const longer = (data: Uint8Array, limit: number): Uint8Array => {
  const digits = Buffer.from([(limit % 128) + 128, (Math.floor(limit / 128) % 128) + 128]);
  const at = Buffer.from(data.buffer, data.byteOffset, 64).indexOf(digits);
  assert.ok(at > 0);
  const out = data.slice();
  out[at] = 129;

  return out;
};

/** A message at its limit, made one byte too long. */
export const overLimit = ({ within, limit }: Limited, full: Uint8Array): Uint8Array =>
  within === "itself" ? oneMore(full) : longer(full, limit);

export interface LargeItem {
  readonly what: string;
  readonly root: string;
  readonly limit: number;
  readonly tooLong: string;
  readonly value: (item: Uint8Array) => RootMessage;
}

export const largeItems: ReadonlyArray<LargeItem> = [
  {
    what: "an entry to load",
    root: "CoreInput",
    limit: 4_194_304,
    tooLong: "too_long",
    value: (item): CoreInput => ({
      kind: { case: "load", value: { after: 0, entries: [item] } },
    }),
  },
  {
    what: "an entry to store",
    root: "CoreOutput",
    limit: 4_194_304,
    tooLong: "too_long",
    value: (item): CoreOutput => ({
      kind: { case: "toStore", value: { expectedHead: 0, entries: [item], decided: [] } },
    }),
  },
  {
    what: "a part to load",
    root: "CoreInput",
    limit: 262_144,
    tooLong: "too_long",
    value: (item): CoreInput => ({ kind: { case: "loadPart", value: { part: item } } }),
  },
  {
    what: "a part to compare",
    root: "CoreInput",
    limit: 262_144,
    tooLong: "too_long",
    value: (item): CoreInput => ({ kind: { case: "comparePart", value: { part: item } } }),
  },
  {
    what: "a part to store",
    root: "CoreOutput",
    limit: 262_144,
    tooLong: "too_long",
    value: (item): CoreOutput => ({
      kind: { case: "part", value: { part: item, more: false } },
    }),
  },
  {
    what: "compressed bytes, with the message around them",
    root: "ServerMessage",
    limit: 16_777_216 - 15,
    tooLong: "message_too_large",
    value: (deflate): ServerMessage => ({
      kind: { case: "compressed", value: { size: 16_777_216, deflate } },
    }),
  },
];
