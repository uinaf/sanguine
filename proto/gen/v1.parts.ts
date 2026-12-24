// Generated from proto/internal/core.proto by tools/schema. Do not edit.
//
// Not for users: only packages/core imports this, and it can change or go in any release. A part
// has no limit of a whole message. Use @sanguine.build/proto/v1 instead.

export {
  type Answer,
  type Author,
  type CanvasObject,
  type Edit,
  type Entries,
  type Refused,
  type Saved,
  hasUnknownAnswer,
  hasUnknownAuthor,
  hasUnknownCanvasObject,
  hasUnknownEntries,
  hasUnknownKindAnswer,
  hasUnknownKindCanvasObject,
  hasUnknownKindRefused,
  hasUnknownRefused,
  hasUnknownSaved,
  itemsInCanvasObject,
  itemsInEdit,
  itemsInEntries,
  readAnswer,
  readAuthor,
  readCanvasObject,
  readEdit,
  readEntries,
  readRefused,
  readSaved,
  writeAnswer,
  writeAuthor,
  writeCanvasObject,
  writeEdit,
  writeEntries,
  writeRefused,
  writeSaved,
} from "./v1.messages.ts";

export {
  decode,
  type Decoded,
  encode,
  type Encoded,
  type Ranges,
  type Reader,
  total,
  type Writer,
} from "../ts/wire.ts";
