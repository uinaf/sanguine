import { maxBytes as coreBytes, maxItems as coreItems } from "../../packages/core/gen/core.ts";
import { maxBytes as bytes, maxItems as items } from "@sanguine.build/proto/v1";
import type { Grant, Proposal as SentProposal } from "../../packages/core/gen/core.ts";

export type Proposal = SentProposal & Pick<Grant, "can"> & Partial<Pick<Grant, "passPosition">>;

export {
  decodeCoreInput,
  decodeCoreOutput,
  DropReason,
  encodeCoreInput,
  encodeCoreOutput,
  Fault,
  GrantSource,
  StateCopy,
} from "../../packages/core/gen/core.ts";

export type {
  Changes,
  ClientRecord,
  CoreInput,
  CoreInputKind,
  CoreOutput,
  CoreOutputKind,
  Decide,
  HeldNames,
  Read,
  ReadChanges,
  SettledNumber,
  View,
} from "../../packages/core/gen/core.ts";

export {
  decodeEntry,
  decodeSnapshotPart,
  encodeEntry,
  encodeSnapshotPart,
  KeptReason,
  maxLevels,
  maxSize,
  RefusalReason,
  RunEnd,
  RunStage,
} from "@sanguine.build/proto/v1";

export type {
  Ancestor,
  Answer,
  Author,
  CanvasObject,
  Change,
  Create,
  Delete,
  Deleted,
  Edit,
  Entry,
  Field,
  FieldBack,
  From,
  Kept,
  Move,
  Moved,
  Place,
  Point,
  Returned,
  RunRequest,
  SavedEdit,
  Sender,
  SetField,
  SetOrder,
  SetPoint,
  SnapshotPart,
  StoredChange,
  StoredField,
  Undo,
  UndoneObject,
  Value,
  ValueKind,
} from "@sanguine.build/proto/v1";

export const maxBytes = { ...bytes, ...coreBytes } as const;
export const maxItems = { ...items, ...coreItems } as const;
export const idLimit = 64;
export const nameLimit = 128;

/** Limits on counts that the schema does not export. */
export const maxCount = {
  changes: 4076,
  fields: 1014,
  orderKey: 64,
  entries: 10_000,
  listedIds: 65_536,
  heldIds: 10_000,
} as const;

/** The format of every entry that this version writes and reads. */
export const format = 6;

export const valueLimit = 65_536;

/** The largest distance of a point from 0, in both directions. */
export const farthest = 2 ** 47 - 1;
export const lastNumber = Number.MAX_SAFE_INTEGER;

/** The time of a sequence that does not care about it. */
export const usualTime = 1000;
