export {
  decodeCoreInput,
  decodeCoreOutput,
  decodeEntry,
  DropReason,
  encodeCoreInput,
  encodeCoreOutput,
  encodeEntry,
  Fault,
  maxSize,
  RefusalReason,
  StateCopy,
} from "@sanguine.build/proto/v1";

export type {
  Answer,
  CanvasObject,
  Change,
  ClientRecord,
  CoreInput,
  CoreInputKind,
  CoreOutput,
  CoreOutputKind,
  Create,
  Edit,
  Entry,
  Field,
  Proposal,
  Read,
  SettledNumber,
  StoredChange,
  StoredField,
  Value,
  ValueKind,
  View,
} from "@sanguine.build/proto/v1";

export const idLimit = 64;
export const valueLimit = 65_536;
export const lastNumber = Number.MAX_SAFE_INTEGER;
