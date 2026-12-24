// Generated from proto/v1/sanguine.proto by tools/schema. Do not edit.

import {
  decode,
  type Decoded,
  encode,
  type Encoded,
  type Ranges,
  type Reader,
  total,
  type Writer,
} from "../ts/wire.ts";

export type { Decoded, Encoded, ReadRefusal, RefusalReason as CodecRefusal, WriteRefusal } from "../ts/wire.ts";

const NO_BYTES = new Uint8Array(0);
const UNKNOWN_CASE = { case: "unknown" } as const;

/** Largest sizes by the formula in model/SPEC.md. The core checks them. */
export const maxSize = {
  canvasObject: 262144,
  entry: 1048576,
} as const;

/** Largest encoded sizes. The codec checks them. */
export const maxBytes = {
  edit: 1048576,
  editContent: 1048576,
  entry: 8388608,
  showOpenEdits: 33554432,
  coreInput: 33555456,
  view: 4194304,
  shown: 4194304,
  coreOutput: 301989888,
  clientMessage: 1052672,
  serverMessage: 16777216,
} as const;

/** Most items in all lists of one message, together. The codec checks them. */
export const maxItems = {
  edit: 4075,
  editContent: 4075,
  entry: 4075,
  coreInput: 100000,
} as const;

/** model/SPEC.md says when each one is given. A newer server can send more of them. */
export const RefusalReason = {
  unspecified: 0,
  numberReused: 1,
  noChanges: 2,
  canvasFull: 3,
  objectDeleted: 4,
  objectExists: 5,
  objectMissing: 6,
  fieldTwice: 7,
  objectTooLarge: 8,
  editTooLarge: 9,
  unavailable: 10,
  tooLarge: 11,
  /** The core stopped on this edit. Only the host gives this reason. */
  trapped: 12,
  /** A change or value of a kind that the server does not know. */
  unknownKind: 13,
} as const;

/** Also holds numbers that a newer peer sends. */
export type RefusalReason = number;

export const isKnownRefusalReason = (value: number): value is (typeof RefusalReason)[keyof typeof RefusalReason] =>
  Number.isInteger(value) && value >= 0 && value < 14;

export const DropReason = {
  unspecified: 0,
  forget: 1,
  unavailable: 2,
  tooLarge: 3,
} as const;

/** Also holds numbers that a newer peer sends. */
export type DropReason = number;

export const isKnownDropReason = (value: number): value is (typeof DropReason)[keyof typeof DropReason] =>
  Number.isInteger(value) && value >= 0 && value < 4;

export const StateCopy = {
  unspecified: 0,
  confirmed: 1,
  decided: 2,
  shown: 3,
} as const;

/** Also holds numbers that a newer peer sends. */
export type StateCopy = number;

export const isKnownStateCopy = (value: number): value is (typeof StateCopy)[keyof typeof StateCopy] =>
  Number.isInteger(value) && value >= 0 && value < 4;

export const Fault = {
  unspecified: 0,
  batchOpen: 1,
  wrongPosition: 2,
  /** An entry that cannot be read, has an unknown kind, does not fit the copy, or makes an object or an entry larger than its size limit. */
  badEntry: 3,
  noBatch: 4,
  /** Stored or Dropped names another head than the open group has. */
  wrongHead: 5,
  /** The bytes are not a CoreInput, or something in it is unknown outside of an edit and an entry. */
  unreadable: 6,
  /** The page does not follow the last one. See Read. */
  readInterrupted: 7,
} as const;

/** Also holds numbers that a newer peer sends. */
export type Fault = number;

export const isKnownFault = (value: number): value is (typeof Fault)[keyof typeof Fault] =>
  Number.isInteger(value) && value >= 0 && value < 8;

export const ReconnectReason = {
  unspecified: 0,
  steppedDown: 1,
  tooSlow: 2,
} as const;

/** Also holds numbers that a newer peer sends. */
export type ReconnectReason = number;

export const isKnownReconnectReason = (value: number): value is (typeof ReconnectReason)[keyof typeof ReconnectReason] =>
  Number.isInteger(value) && value >= 0 && value < 3;

/** A field that someone set to nothing. A field that nobody wrote is not listed at all. */
export interface Nothing {
  readonly unknown?: Uint8Array | undefined;
}

export type ValueKind =
  | { readonly case: "nothing"; readonly value: Nothing }
  | { readonly case: "flag"; readonly value: boolean }
  /** Lengths are whole numbers of 1/64 pixel. */
  | { readonly case: "whole"; readonly value: number }
  | { readonly case: "text"; readonly value: string }
  | { readonly case: "data"; readonly value: Uint8Array }
  | { readonly case: "unknown" };

export interface Value {
  /** No case means a kind that this peer does not know. It is kept and passed on. */
  readonly kind: ValueKind;
  readonly unknown?: Uint8Array | undefined;
}

/** The person or agent that an edit comes from. The server sets it, never the client. */
export interface Author {
  readonly id: string;
  readonly unknown?: Uint8Array | undefined;
}

export interface Field {
  readonly name: string;
  readonly value: Value;
  readonly unknown?: Uint8Array | undefined;
}

export interface StoredField {
  readonly name: string;
  readonly value: Value;
  readonly writer: Author;
  readonly unknown?: Uint8Array | undefined;
}

/** An object as the canvas holds it. Fields are sorted by the bytes of their names. Its size limit holds for every edit and also for every entry that is loaded. */
export interface CanvasObject {
  readonly id: string;
  readonly type: string;
  readonly fields: readonly StoredField[];
  readonly unknown?: Uint8Array | undefined;
}

export interface Create {
  readonly objectId: string;
  readonly type: string;
  readonly fields: readonly Field[];
  readonly unknown?: Uint8Array | undefined;
}

export interface SetField {
  readonly objectId: string;
  readonly field: Field;
  readonly unknown?: Uint8Array | undefined;
}

export interface Delete {
  readonly objectId: string;
  readonly unknown?: Uint8Array | undefined;
}

export type ChangeKind =
  | { readonly case: "create"; readonly value: Create }
  | { readonly case: "setField"; readonly value: SetField }
  | { readonly case: "delete"; readonly value: Delete }
  | { readonly case: "unknown" };

export interface Change {
  readonly kind: ChangeKind;
  readonly unknown?: Uint8Array | undefined;
}

/** Saved as a whole or refused as a whole. The core refuses it with unknown_kind if has_unknown finds anything in it.  Its items are its changes and the fields of the objects that it creates. By the size formula in model/SPEC.md, an edit with more changes, fields or items than the limits here has an entry above max_size, so it could never be saved. The client's own codec refuses to write it. The client then tells the person that the change is too large and never adds it to the open edits. */
export interface Edit {
  readonly clientId: string;
  /** Each client counts from 1. */
  readonly number: number;
  /** SHA-256 of the bytes that the client's encoder wrote for EditContent. The client computes it once, stores it with the edit and sends the same 32 bytes on every resend. The server never computes it again. It only compares. */
  readonly digest: Uint8Array;
  readonly changes: readonly Change[];
  readonly unknown?: Uint8Array | undefined;
}

/** What the client hashes for the digest of an edit. It is never sent. */
export interface EditContent {
  readonly changes: readonly Change[];
  readonly unknown?: Uint8Array | undefined;
}

export interface FieldSet {
  readonly objectId: string;
  readonly field: Field;
  readonly replaced: Value;
  /** Absent when nobody had written the field. */
  readonly replacedWriter?: Author | undefined;
  readonly unknown?: Uint8Array | undefined;
}

export interface Deleted {
  readonly object: CanvasObject;
  readonly unknown?: Uint8Array | undefined;
}

export type StoredChangeKind =
  | { readonly case: "created"; readonly value: Create }
  | { readonly case: "fieldSet"; readonly value: FieldSet }
  | { readonly case: "deleted"; readonly value: Deleted }
  | { readonly case: "unknown" };

export interface StoredChange {
  /** No case means a change that this peer does not know. It must not apply the entry. */
  readonly kind: StoredChangeKind;
  readonly unknown?: Uint8Array | undefined;
}

/** One line of the log. Entries carries its position. An unknown field in it has no meaning for this format, so the reader does not keep it. An unknown kind is BAD_ENTRY, and has_unknown_kind finds it.  Reading an entry takes at most three times its bytes and 1.5 KiB for each item, so any entry takes less than 32 MiB. */
export interface Entry {
  /** Version of the meaning of an entry. This file is 1. */
  readonly format: number;
  readonly author: Author;
  readonly clientId: string;
  readonly editNumber: number;
  readonly digest: Uint8Array;
  readonly changes: readonly StoredChange[];
  readonly unknown?: Uint8Array | undefined;
}

/** Entries in order. The first one has position after + 1, and there are no gaps. Positions are not sent, so whoever packs rows of the journal must check first that they are consecutive. */
export interface Entries {
  readonly after: number;
  /** Each item is an encoded Entry, so that a host can store and send it without reading it. */
  readonly entries: readonly Uint8Array[];
  readonly unknown?: Uint8Array | undefined;
}

export interface Saved {
  readonly position: number;
  readonly unknown?: Uint8Array | undefined;
}

/** The number is below the client's floor, so its first answer is gone. */
export interface Forgotten {
  readonly unknown?: Uint8Array | undefined;
}

export interface Refused {
  readonly reason: RefusalReason;
  readonly unknown?: Uint8Array | undefined;
}

export type AnswerOutcome =
  | { readonly case: "saved"; readonly value: Saved }
  | { readonly case: "refused"; readonly value: Refused }
  | { readonly case: "forgotten"; readonly value: Forgotten }
  | { readonly case: "unknown" };

export interface Answer {
  readonly clientId: string;
  readonly editNumber: number;
  readonly outcome: AnswerOutcome;
  readonly unknown?: Uint8Array | undefined;
}

/** An edit with what the host knows about its sender. */
export interface Proposal {
  readonly author: Author;
  readonly oldestOpenEdit: number;
  readonly edit: Edit;
  readonly unknown?: Uint8Array | undefined;
}

export interface Decide {
  readonly proposals: readonly Proposal[];
  readonly unknown?: Uint8Array | undefined;
}

export interface Stored {
  /** The head that the open group reaches. */
  readonly head: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface Dropped {
  /** The head that the open group would have reached. */
  readonly head: number;
  readonly reason: DropReason;
  readonly unknown?: Uint8Array | undefined;
}

/** All open edits of one tab, to show and not to settle. Its size limit and the item limit of CoreInput are the limits on unsaved work in one tab: a client refuses a new local edit that would not fit here any more, and says so. */
export interface ShowOpenEdits {
  readonly proposals: readonly Proposal[];
  readonly unknown?: Uint8Array | undefined;
}

/** Asks for one page of a copy. Page 0 starts a reading, also while another one goes on. While a page says more, the host asks for the next number of the same copy. Any other page number or copy is the fault READ_INTERRUPTED. Every input other than read ends the reading, also one that gives a fault, and so does a read that gives a fault.  All pages of one reading, put together in order, are the copy. Where the core cuts it is free, but a page that says more always goes on: it has an object, a deleted id, a client that was not there yet, or the next settled number of one. An object is never cut. An empty copy has one empty page. */
export interface Read {
  readonly copy: StateCopy;
  readonly page: number;
  readonly unknown?: Uint8Array | undefined;
}

export type CoreInputKind =
  | { readonly case: "load"; readonly value: Entries }
  | { readonly case: "decide"; readonly value: Decide }
  | { readonly case: "stored"; readonly value: Stored }
  | { readonly case: "dropped"; readonly value: Dropped }
  | { readonly case: "preview"; readonly value: ShowOpenEdits }
  | { readonly case: "read"; readonly value: Read }
  | { readonly case: "unknown" };

/** The core answers UNREADABLE if has_unknown finds anything in it. That leaves out each Edit, which is refused alone, and the encoded entries.  Its items are the proposals and everything that counts for the edits in them, or the entries to load. Any edit fits alone. The host splits a group with more items and never refuses an edit for this.  Reading an input takes at most three times its bytes and 1 KiB for each item, so any input takes less than 196 MiB. That does not count what the core reads from the entries of a load.  A whole load takes less than 130 MiB, but only if the core frees each entry before it reads the next one. All entries at once can need more than 4 GiB. */
export interface CoreInput {
  readonly kind: CoreInputKind;
  readonly unknown?: Uint8Array | undefined;
}

/** The core did what the input asked and has nothing to say, also after a Decide without proposals. */
export interface Done {
  readonly unknown?: Uint8Array | undefined;
}

/** Entries to store in one commit. The answers wait for Stored. */
export interface Batch {
  readonly expectedHead: number;
  /** Each item is an encoded Entry. */
  readonly entries: readonly Uint8Array[];
  readonly unknown?: Uint8Array | undefined;
}

/** Always has at least one answer. */
export interface Released {
  readonly answers: readonly Answer[];
  /** Absent when nothing new was confirmed. */
  readonly toSend?: Entries | undefined;
  readonly unknown?: Uint8Array | undefined;
}

export type SettledNumberOutcome =
  | { readonly case: "saved"; readonly value: Saved }
  | { readonly case: "refused"; readonly value: Refused }
  | { readonly case: "unknown" };

export interface SettledNumber {
  readonly number: number;
  readonly digest: Uint8Array;
  readonly outcome: SettledNumberOutcome;
  readonly unknown?: Uint8Array | undefined;
}

export interface ClientRecord {
  readonly clientId: string;
  readonly floor: number;
  readonly settled: readonly SettledNumber[];
  readonly unknown?: Uint8Array | undefined;
}

/** One page of the confirmed or the decided copy: the objects, then the deleted ids, then the clients, each in the order of model/SPEC.md. Every page has the head. A client whose settled numbers do not fit comes again on the next page, with the same floor and the numbers that follow. An object of the largest size always fits. */
export interface View {
  readonly head: number;
  readonly objects: readonly CanvasObject[];
  readonly deletedIds: readonly string[];
  readonly clients: readonly ClientRecord[];
  readonly more: boolean;
  readonly unknown?: Uint8Array | undefined;
}

/** One page of the shown copy. An object of the largest size always fits. */
export interface Shown {
  readonly objects: readonly CanvasObject[];
  readonly more: boolean;
  readonly unknown?: Uint8Array | undefined;
}

export type CoreOutputKind =
  | { readonly case: "done"; readonly value: Done }
  | { readonly case: "toStore"; readonly value: Batch }
  | { readonly case: "released"; readonly value: Released }
  | { readonly case: "view"; readonly value: View }
  | { readonly case: "shown"; readonly value: Shown }
  | { readonly case: "fault"; readonly value: Fault }
  | { readonly case: "unknown" };

export interface CoreOutput {
  readonly kind: CoreOutputKind;
  readonly unknown?: Uint8Array | undefined;
}

export interface Hello {
  /** The protocol that the client speaks. This file is 1. */
  readonly protocol: number;
  /** Empty on a first visit. The server then gives one out. */
  readonly clientId: string;
  /** Empty when the client has no entries yet. */
  readonly historyId: string;
  /** Last entry that the client has. */
  readonly position: number;
  readonly unknown?: Uint8Array | undefined;
}

/** What a drag shows before it is an edit. It is never stored. */
export interface DragPreview {
  readonly objectId: string;
  /** Empty when the drag is over. */
  readonly fields: readonly Field[];
  readonly unknown?: Uint8Array | undefined;
}

export type ClientMessageKind =
  | { readonly case: "hello"; readonly value: Hello }
  | { readonly case: "edit"; readonly value: Edit }
  | { readonly case: "drag"; readonly value: DragPreview }
  | { readonly case: "unknown" };

export interface ClientMessage {
  /** The lowest number without an answer, or the next number when all have one. */
  readonly oldestOpenEdit: number;
  readonly kind: ClientMessageKind;
  readonly unknown?: Uint8Array | undefined;
}

export interface Welcome {
  readonly you: Author;
  readonly clientId: string;
  readonly historyId: string;
  /** Newest confirmed entry. The client is live once it has it. */
  readonly position: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface PeerDrag {
  readonly author: Author;
  readonly clientId: string;
  readonly drag: DragPreview;
  readonly unknown?: Uint8Array | undefined;
}

export interface Reconnect {
  readonly reason: ReconnectReason;
  readonly unknown?: Uint8Array | undefined;
}

/** Whoever unpacks it stops as soon as more than size bytes come out. It refuses fewer bytes, a broken stream and a message that is compressed twice. openServerMessage does all of this. Feed the stream in small parts: Chromium unpacks a whole part before anyone can stop it. Opening one holds less than 113 MiB of data: seven times the largest size, if no copy is collected before the end, and less than 1 MiB of objects. The seven are the input, its copy, the parts of that, what comes out, that joined, and the texts, which can take two bytes for each byte here. */
export interface Compressed {
  /** Exact size after decompression. */
  readonly size: number;
  /** Raw DEFLATE of an encoded ServerMessage that is not compressed itself. */
  readonly deflate: Uint8Array;
  readonly unknown?: Uint8Array | undefined;
}

export type ServerMessageKind =
  | { readonly case: "welcome"; readonly value: Welcome }
  | { readonly case: "entries"; readonly value: Entries }
  | { readonly case: "answer"; readonly value: Answer }
  | { readonly case: "reconnect"; readonly value: Reconnect }
  | { readonly case: "drag"; readonly value: PeerDrag }
  | { readonly case: "compressed"; readonly value: Compressed }
  | { readonly case: "unknown" };

export interface ServerMessage {
  readonly kind: ServerMessageKind;
  readonly unknown?: Uint8Array | undefined;
}

const readNothing = (reader: Reader, end: number): Nothing => {
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      default:
        reader.skip(key, 0, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeNothing = (writer: Writer, value: Nothing): void => {
  writer.unknown(value.unknown, 0, "Nothing.unknown");
};

const readValue = (reader: Reader, end: number): Value => {
  let kind: ValueKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 62, 2, start);
        kind = { case: "nothing", value: readNothing(reader, reader.message(end, 9007199254740991)) };
        break;
      case 16:
        seen = reader.once(seen, 62, 4, start);
        kind = { case: "flag", value: reader.unsigned(end, 0, 1) === 1 };
        break;
      case 24:
        seen = reader.once(seen, 62, 8, start);
        kind = { case: "whole", value: reader.signed(end) };
        break;
      case 34:
        seen = reader.once(seen, 62, 16, start);
        kind = { case: "text", value: reader.text(end, 0, 65536) };
        break;
      case 42:
        seen = reader.once(seen, 62, 32, start);
        kind = { case: "data", value: reader.bytes(end, 0, 65536) };
        break;
      default:
        reader.skip(key, 62, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeValue = (writer: Writer, value: Value): void => {
  writer.unknown(value.unknown, 62, "Value.unknown");
  switch (value.kind.case) {
    case "nothing": {
      const before = writer.used;
      writeNothing(writer, value.kind.value);
      writer.message(10, before);
      break;
    }
    case "flag": {
      writer.flag(16, value.kind.value);
      break;
    }
    case "whole": {
      writer.signed(24, value.kind.value, "Value.whole");
      break;
    }
    case "text": {
      writer.text(34, value.kind.value, 0, 65536, "Value.text");
      break;
    }
    case "data": {
      writer.bytes(42, value.kind.value, 0, 65536, "Value.data");
      break;
    }
    case "unknown":
      break;
  }
};

const readAuthor = (reader: Reader, end: number): Author => {
  let id: string = "";
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        id = reader.text(end, 1, 128);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { id, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeAuthor = (writer: Writer, value: Author): void => {
  writer.unknown(value.unknown, 2, "Author.unknown");
  {
    writer.text(10, value.id, 1, 128, "Author.id");
  }
};

const readField = (reader: Reader, end: number): Field => {
  let name: string = "";
  let value: Value | undefined = undefined;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        name = reader.text(end, 1, 64);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        value = readValue(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);
  if (value === undefined) return reader.stop("missing", end);

  return { name, value, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeField = (writer: Writer, value: Field): void => {
  writer.unknown(value.unknown, 6, "Field.unknown");
  {
    const before = writer.used;
    writeValue(writer, value.value);
    writer.message(18, before);
  }
  {
    writer.text(10, value.name, 1, 64, "Field.name");
  }
};

const readStoredField = (reader: Reader, end: number): StoredField => {
  let name: string = "";
  let value: Value | undefined = undefined;
  let writer: Author | undefined = undefined;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        name = reader.text(end, 1, 64);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        value = readValue(reader, reader.message(end, 9007199254740991));
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        writer = readAuthor(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);
  if (value === undefined) return reader.stop("missing", end);
  if (writer === undefined) return reader.stop("missing", end);

  return { name, value, writer, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeStoredField = (writer: Writer, value: StoredField): void => {
  writer.unknown(value.unknown, 14, "StoredField.unknown");
  {
    const before = writer.used;
    writeAuthor(writer, value.writer);
    writer.message(26, before);
  }
  {
    const before = writer.used;
    writeValue(writer, value.value);
    writer.message(18, before);
  }
  {
    writer.text(10, value.name, 1, 64, "StoredField.name");
  }
};

const readCanvasObject = (reader: Reader, end: number): CanvasObject => {
  let id: string = "";
  let type: string = "";
  const fields: StoredField[] = [];
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        id = reader.text(end, 1, 64);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        type = reader.text(end, 1, 64);
        break;
      case 26:
        reader.room(fields.length, 1015, start);
        fields.push(readStoredField(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { id, type, fields, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeCanvasObject = (writer: Writer, value: CanvasObject): void => {
  writer.unknown(value.unknown, 14, "CanvasObject.unknown");
  writer.count(value.fields.length, 1015, "CanvasObject.fields");

  for (let index = value.fields.length - 1; index >= 0; index -= 1) {
    const item = value.fields[index];

    if (item !== undefined) {
      const before = writer.used;
      writeStoredField(writer, item);
      writer.message(26, before);
    }
  }
  {
    writer.text(18, value.type, 1, 64, "CanvasObject.type");
  }
  {
    writer.text(10, value.id, 1, 64, "CanvasObject.id");
  }
};

const readCreate = (reader: Reader, end: number): Create => {
  let objectId: string = "";
  let type: string = "";
  const fields: Field[] = [];
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        objectId = reader.text(end, 1, 64);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        type = reader.text(end, 1, 64);
        break;
      case 26:
        reader.room(fields.length, 1015, start);
        fields.push(readField(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { objectId, type, fields, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeCreate = (writer: Writer, value: Create): void => {
  writer.unknown(value.unknown, 14, "Create.unknown");
  writer.count(value.fields.length, 1015, "Create.fields");

  for (let index = value.fields.length - 1; index >= 0; index -= 1) {
    const item = value.fields[index];

    if (item !== undefined) {
      const before = writer.used;
      writeField(writer, item);
      writer.message(26, before);
    }
  }
  {
    writer.text(18, value.type, 1, 64, "Create.type");
  }
  {
    writer.text(10, value.objectId, 1, 64, "Create.objectId");
  }
};

const readSetField = (reader: Reader, end: number): SetField => {
  let objectId: string = "";
  let field: Field | undefined = undefined;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        objectId = reader.text(end, 1, 64);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        field = readField(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);
  if (field === undefined) return reader.stop("missing", end);

  return { objectId, field, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeSetField = (writer: Writer, value: SetField): void => {
  writer.unknown(value.unknown, 6, "SetField.unknown");
  {
    const before = writer.used;
    writeField(writer, value.field);
    writer.message(18, before);
  }
  {
    writer.text(10, value.objectId, 1, 64, "SetField.objectId");
  }
};

const readDelete = (reader: Reader, end: number): Delete => {
  let objectId: string = "";
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        objectId = reader.text(end, 1, 64);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { objectId, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeDelete = (writer: Writer, value: Delete): void => {
  writer.unknown(value.unknown, 2, "Delete.unknown");
  {
    writer.text(10, value.objectId, 1, 64, "Delete.objectId");
  }
};

const readChange = (reader: Reader, end: number): Change => {
  let kind: ChangeKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 14, 2, start);
        kind = { case: "create", value: readCreate(reader, reader.message(end, 9007199254740991)) };
        break;
      case 18:
        seen = reader.once(seen, 14, 4, start);
        kind = { case: "setField", value: readSetField(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 14, 8, start);
        kind = { case: "delete", value: readDelete(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeChange = (writer: Writer, value: Change): void => {
  writer.unknown(value.unknown, 14, "Change.unknown");
  switch (value.kind.case) {
    case "create": {
      const before = writer.used;
      writeCreate(writer, value.kind.value);
      writer.message(10, before);
      break;
    }
    case "setField": {
      const before = writer.used;
      writeSetField(writer, value.kind.value);
      writer.message(18, before);
      break;
    }
    case "delete": {
      const before = writer.used;
      writeDelete(writer, value.kind.value);
      writer.message(26, before);
      break;
    }
    case "unknown":
      break;
  }
};

const readEdit = (reader: Reader, end: number): Edit => {
  const kept = reader.hold(4075);
  let clientId: string = "";
  let number: number = 0;
  let digest: Uint8Array = NO_BYTES;
  const changes: Change[] = [];
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        clientId = reader.text(end, 1, 64);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        number = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        digest = reader.bytes(end, 32, 32);
        break;
      case 34:
        reader.room(changes.length, 4060, start);
        changes.push(readChange(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 14) !== 14) return reader.stop("missing", end);

  reader.release(kept);

  return { clientId, number, digest, changes, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeEdit = (writer: Writer, value: Edit): void => {
  const kept = writer.hold(4075, "Edit");
  writer.unknown(value.unknown, 30, "Edit.unknown");
  writer.count(value.changes.length, 4060, "Edit.changes");

  for (let index = value.changes.length - 1; index >= 0; index -= 1) {
    const item = value.changes[index];

    if (item !== undefined) {
      const before = writer.used;
      writeChange(writer, item);
      writer.message(34, before);
    }
  }
  {
    writer.bytes(26, value.digest, 32, 32, "Edit.digest");
  }
  {
    writer.unsigned(16, value.number, 1, 9007199254740991, "Edit.number");
  }
  {
    writer.text(10, value.clientId, 1, 64, "Edit.clientId");
  }
  writer.release(kept);
};

const readEditContent = (reader: Reader, end: number): EditContent => {
  const kept = reader.hold(4075);
  const changes: Change[] = [];
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(changes.length, 4060, start);
        changes.push(readChange(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  reader.release(kept);

  return { changes, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeEditContent = (writer: Writer, value: EditContent): void => {
  const kept = writer.hold(4075, "EditContent");
  writer.unknown(value.unknown, 2, "EditContent.unknown");
  writer.count(value.changes.length, 4060, "EditContent.changes");

  for (let index = value.changes.length - 1; index >= 0; index -= 1) {
    const item = value.changes[index];

    if (item !== undefined) {
      const before = writer.used;
      writeChange(writer, item);
      writer.message(10, before);
    }
  }
  writer.release(kept);
};

const readFieldSet = (reader: Reader, end: number): FieldSet => {
  let objectId: string = "";
  let field: Field | undefined = undefined;
  let replaced: Value | undefined = undefined;
  let replacedWriter: Author | undefined = undefined;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        objectId = reader.text(end, 1, 64);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        field = readField(reader, reader.message(end, 9007199254740991));
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        replaced = readValue(reader, reader.message(end, 9007199254740991));
        break;
      case 34:
        seen = reader.once(seen, 16, 16, start);
        replacedWriter = readAuthor(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);
  if (field === undefined) return reader.stop("missing", end);
  if (replaced === undefined) return reader.stop("missing", end);

  return { objectId, field, replaced, replacedWriter, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeFieldSet = (writer: Writer, value: FieldSet): void => {
  writer.unknown(value.unknown, 30, "FieldSet.unknown");
  if (value.replacedWriter !== undefined) {
    const before = writer.used;
    writeAuthor(writer, value.replacedWriter);
    writer.message(34, before);
  }
  {
    const before = writer.used;
    writeValue(writer, value.replaced);
    writer.message(26, before);
  }
  {
    const before = writer.used;
    writeField(writer, value.field);
    writer.message(18, before);
  }
  {
    writer.text(10, value.objectId, 1, 64, "FieldSet.objectId");
  }
};

const readDeleted = (reader: Reader, end: number): Deleted => {
  let object: CanvasObject | undefined = undefined;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        object = readCanvasObject(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if (object === undefined) return reader.stop("missing", end);

  return { object, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeDeleted = (writer: Writer, value: Deleted): void => {
  writer.unknown(value.unknown, 2, "Deleted.unknown");
  {
    const before = writer.used;
    writeCanvasObject(writer, value.object);
    writer.message(10, before);
  }
};

const readStoredChange = (reader: Reader, end: number): StoredChange => {
  let kind: StoredChangeKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 14, 2, start);
        kind = { case: "created", value: readCreate(reader, reader.message(end, 9007199254740991)) };
        break;
      case 18:
        seen = reader.once(seen, 14, 4, start);
        kind = { case: "fieldSet", value: readFieldSet(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 14, 8, start);
        kind = { case: "deleted", value: readDeleted(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeStoredChange = (writer: Writer, value: StoredChange): void => {
  writer.unknown(value.unknown, 14, "StoredChange.unknown");
  switch (value.kind.case) {
    case "created": {
      const before = writer.used;
      writeCreate(writer, value.kind.value);
      writer.message(10, before);
      break;
    }
    case "fieldSet": {
      const before = writer.used;
      writeFieldSet(writer, value.kind.value);
      writer.message(18, before);
      break;
    }
    case "deleted": {
      const before = writer.used;
      writeDeleted(writer, value.kind.value);
      writer.message(26, before);
      break;
    }
    case "unknown":
      break;
  }
};

const readEntry = (reader: Reader, end: number): Entry => {
  const kept = reader.hold(4075);
  let format: number = 0;
  let author: Author | undefined = undefined;
  let clientId: string = "";
  let editNumber: number = 0;
  let digest: Uint8Array = NO_BYTES;
  const changes: StoredChange[] = [];
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        format = reader.unsigned(end, 1, 4294967295);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        author = readAuthor(reader, reader.message(end, 9007199254740991));
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        clientId = reader.text(end, 1, 64);
        break;
      case 32:
        seen = reader.once(seen, 16, 16, start);
        editNumber = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 42:
        seen = reader.once(seen, 32, 32, start);
        digest = reader.bytes(end, 32, 32);
        break;
      case 50:
        reader.room(changes.length, 4060, start);
        changes.push(readStoredChange(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 126, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 58) !== 58) return reader.stop("missing", end);
  if (author === undefined) return reader.stop("missing", end);

  reader.release(kept);

  return { format, author, clientId, editNumber, digest, changes, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeEntry = (writer: Writer, value: Entry): void => {
  const kept = writer.hold(4075, "Entry");
  writer.unknown(value.unknown, 126, "Entry.unknown");
  writer.count(value.changes.length, 4060, "Entry.changes");

  for (let index = value.changes.length - 1; index >= 0; index -= 1) {
    const item = value.changes[index];

    if (item !== undefined) {
      const before = writer.used;
      writeStoredChange(writer, item);
      writer.message(50, before);
    }
  }
  {
    writer.bytes(42, value.digest, 32, 32, "Entry.digest");
  }
  {
    writer.unsigned(32, value.editNumber, 1, 9007199254740991, "Entry.editNumber");
  }
  {
    writer.text(26, value.clientId, 1, 64, "Entry.clientId");
  }
  {
    const before = writer.used;
    writeAuthor(writer, value.author);
    writer.message(18, before);
  }
  {
    writer.unsigned(8, value.format, 1, 4294967295, "Entry.format");
  }
  writer.release(kept);
};

const readEntries = (reader: Reader, end: number): Entries => {
  let after: number = 0;
  const entries: Uint8Array[] = [];
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        after = reader.unsigned(end, 0, 9007199254740991);
        break;
      case 18:
        reader.room(entries.length, 10000, start);
        entries.push(reader.bytes(end, 1, 8388608));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  reader.counted(after, entries.length, end);

  return { after, entries, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeEntries = (writer: Writer, value: Entries): void => {
  writer.counted(value.after, value.entries.length, "Entries.entries");
  writer.unknown(value.unknown, 6, "Entries.unknown");
  writer.count(value.entries.length, 10000, "Entries.entries");

  for (let index = value.entries.length - 1; index >= 0; index -= 1) {
    const item = value.entries[index];

    if (item !== undefined) {
      writer.bytes(18, item, 1, 8388608, "Entries.entries");
    }
  }
  if (value.after !== 0) {
    writer.unsigned(8, value.after, 0, 9007199254740991, "Entries.after");
  }
};

const readSaved = (reader: Reader, end: number): Saved => {
  let position: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        position = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { position, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeSaved = (writer: Writer, value: Saved): void => {
  writer.unknown(value.unknown, 2, "Saved.unknown");
  {
    writer.unsigned(8, value.position, 1, 9007199254740991, "Saved.position");
  }
};

const readForgotten = (reader: Reader, end: number): Forgotten => {
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      default:
        reader.skip(key, 0, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeForgotten = (writer: Writer, value: Forgotten): void => {
  writer.unknown(value.unknown, 0, "Forgotten.unknown");
};

const readRefused = (reader: Reader, end: number): Refused => {
  let reason: RefusalReason = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        reason = reader.unsigned(end, 1, 2147483647);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { reason, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeRefused = (writer: Writer, value: Refused): void => {
  writer.unknown(value.unknown, 2, "Refused.unknown");
  {
    writer.unsigned(8, value.reason, 1, 2147483647, "Refused.reason");
  }
};

const readAnswer = (reader: Reader, end: number): Answer => {
  let clientId: string = "";
  let editNumber: number = 0;
  let outcome: AnswerOutcome = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        clientId = reader.text(end, 1, 64);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        editNumber = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 26:
        seen = reader.once(seen, 56, 8, start);
        outcome = { case: "saved", value: readSaved(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 56, 16, start);
        outcome = { case: "refused", value: readRefused(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 56, 32, start);
        outcome = { case: "forgotten", value: readForgotten(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 62, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { clientId, editNumber, outcome, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeAnswer = (writer: Writer, value: Answer): void => {
  writer.unknown(value.unknown, 62, "Answer.unknown");
  switch (value.outcome.case) {
    case "saved": {
      const before = writer.used;
      writeSaved(writer, value.outcome.value);
      writer.message(26, before);
      break;
    }
    case "refused": {
      const before = writer.used;
      writeRefused(writer, value.outcome.value);
      writer.message(34, before);
      break;
    }
    case "forgotten": {
      const before = writer.used;
      writeForgotten(writer, value.outcome.value);
      writer.message(42, before);
      break;
    }
    case "unknown":
      break;
  }
  {
    writer.unsigned(16, value.editNumber, 1, 9007199254740991, "Answer.editNumber");
  }
  {
    writer.text(10, value.clientId, 1, 64, "Answer.clientId");
  }
};

const readProposal = (reader: Reader, end: number): Proposal => {
  let author: Author | undefined = undefined;
  let oldestOpenEdit: number = 0;
  let edit: Edit | undefined = undefined;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        author = readAuthor(reader, reader.message(end, 9007199254740991));
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        oldestOpenEdit = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        edit = readEdit(reader, reader.message(end, 1048576));
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 4) !== 4) return reader.stop("missing", end);
  if (author === undefined) return reader.stop("missing", end);
  if (edit === undefined) return reader.stop("missing", end);

  return { author, oldestOpenEdit, edit, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeProposal = (writer: Writer, value: Proposal): void => {
  writer.unknown(value.unknown, 14, "Proposal.unknown");
  {
    const before = writer.used;
    const outer = writer.narrow(1048576, "too_long", "Proposal.edit");
    writeEdit(writer, value.edit);
    writer.widen(outer);
    writer.message(26, before);
  }
  {
    writer.unsigned(16, value.oldestOpenEdit, 1, 9007199254740991, "Proposal.oldestOpenEdit");
  }
  {
    const before = writer.used;
    writeAuthor(writer, value.author);
    writer.message(10, before);
  }
};

const readDecide = (reader: Reader, end: number): Decide => {
  const proposals: Proposal[] = [];
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(proposals.length, 256, start);
        proposals.push(readProposal(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { proposals, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeDecide = (writer: Writer, value: Decide): void => {
  writer.unknown(value.unknown, 2, "Decide.unknown");
  writer.count(value.proposals.length, 256, "Decide.proposals");

  for (let index = value.proposals.length - 1; index >= 0; index -= 1) {
    const item = value.proposals[index];

    if (item !== undefined) {
      const before = writer.used;
      writeProposal(writer, item);
      writer.message(10, before);
    }
  }
};

const readStored = (reader: Reader, end: number): Stored => {
  let head: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        head = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { head, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeStored = (writer: Writer, value: Stored): void => {
  writer.unknown(value.unknown, 2, "Stored.unknown");
  {
    writer.unsigned(8, value.head, 1, 9007199254740991, "Stored.head");
  }
};

const readDropped = (reader: Reader, end: number): Dropped => {
  let head: number = 0;
  let reason: DropReason = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        head = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        reason = reader.unsigned(end, 1, 2147483647);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { head, reason, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeDropped = (writer: Writer, value: Dropped): void => {
  writer.unknown(value.unknown, 6, "Dropped.unknown");
  {
    writer.unsigned(16, value.reason, 1, 2147483647, "Dropped.reason");
  }
  {
    writer.unsigned(8, value.head, 1, 9007199254740991, "Dropped.head");
  }
};

const readShowOpenEdits = (reader: Reader, end: number): ShowOpenEdits => {
  const proposals: Proposal[] = [];
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(proposals.length, 100000, start);
        proposals.push(readProposal(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { proposals, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeShowOpenEdits = (writer: Writer, value: ShowOpenEdits): void => {
  writer.unknown(value.unknown, 2, "ShowOpenEdits.unknown");
  writer.count(value.proposals.length, 100000, "ShowOpenEdits.proposals");

  for (let index = value.proposals.length - 1; index >= 0; index -= 1) {
    const item = value.proposals[index];

    if (item !== undefined) {
      const before = writer.used;
      writeProposal(writer, item);
      writer.message(10, before);
    }
  }
};

const readRead = (reader: Reader, end: number): Read => {
  let copy: StateCopy = 0;
  let page: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        copy = reader.unsigned(end, 1, 2147483647);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        page = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { copy, page, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeRead = (writer: Writer, value: Read): void => {
  writer.unknown(value.unknown, 6, "Read.unknown");
  if (value.page !== 0) {
    writer.unsigned(16, value.page, 0, 4294967295, "Read.page");
  }
  {
    writer.unsigned(8, value.copy, 1, 2147483647, "Read.copy");
  }
};

const readCoreInput = (reader: Reader, end: number): CoreInput => {
  const kept = reader.hold(100000);
  let kind: CoreInputKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 126, 2, start);
        kind = { case: "load", value: readEntries(reader, reader.message(end, 9007199254740991)) };
        break;
      case 18:
        seen = reader.once(seen, 126, 4, start);
        kind = { case: "decide", value: readDecide(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 126, 8, start);
        kind = { case: "stored", value: readStored(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 126, 16, start);
        kind = { case: "dropped", value: readDropped(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 126, 32, start);
        kind = { case: "preview", value: readShowOpenEdits(reader, reader.message(end, 33554432)) };
        break;
      case 50:
        seen = reader.once(seen, 126, 64, start);
        kind = { case: "read", value: readRead(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 126, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  reader.release(kept);

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeCoreInput = (writer: Writer, value: CoreInput): void => {
  const kept = writer.hold(100000, "CoreInput");
  writer.unknown(value.unknown, 126, "CoreInput.unknown");
  switch (value.kind.case) {
    case "load": {
      const before = writer.used;
      writeEntries(writer, value.kind.value);
      writer.message(10, before);
      break;
    }
    case "decide": {
      const before = writer.used;
      writeDecide(writer, value.kind.value);
      writer.message(18, before);
      break;
    }
    case "stored": {
      const before = writer.used;
      writeStored(writer, value.kind.value);
      writer.message(26, before);
      break;
    }
    case "dropped": {
      const before = writer.used;
      writeDropped(writer, value.kind.value);
      writer.message(34, before);
      break;
    }
    case "preview": {
      const before = writer.used;
      const outer = writer.narrow(33554432, "too_long", "CoreInput.preview");
      writeShowOpenEdits(writer, value.kind.value);
      writer.widen(outer);
      writer.message(42, before);
      break;
    }
    case "read": {
      const before = writer.used;
      writeRead(writer, value.kind.value);
      writer.message(50, before);
      break;
    }
    case "unknown":
      break;
  }
  writer.release(kept);
};

const readDone = (reader: Reader, end: number): Done => {
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      default:
        reader.skip(key, 0, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeDone = (writer: Writer, value: Done): void => {
  writer.unknown(value.unknown, 0, "Done.unknown");
};

const readBatch = (reader: Reader, end: number): Batch => {
  let expectedHead: number = 0;
  const entries: Uint8Array[] = [];
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        expectedHead = reader.unsigned(end, 0, 9007199254740991);
        break;
      case 18:
        reader.room(entries.length, 256, start);
        entries.push(reader.bytes(end, 1, 8388608));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  reader.counted(expectedHead, entries.length, end);

  return { expectedHead, entries, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeBatch = (writer: Writer, value: Batch): void => {
  writer.counted(value.expectedHead, value.entries.length, "Batch.entries");
  writer.unknown(value.unknown, 6, "Batch.unknown");
  writer.count(value.entries.length, 256, "Batch.entries");

  for (let index = value.entries.length - 1; index >= 0; index -= 1) {
    const item = value.entries[index];

    if (item !== undefined) {
      writer.bytes(18, item, 1, 8388608, "Batch.entries");
    }
  }
  if (value.expectedHead !== 0) {
    writer.unsigned(8, value.expectedHead, 0, 9007199254740991, "Batch.expectedHead");
  }
};

const readReleased = (reader: Reader, end: number): Released => {
  const answers: Answer[] = [];
  let toSend: Entries | undefined = undefined;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(answers.length, 256, start);
        answers.push(readAnswer(reader, reader.message(end, 9007199254740991)));
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        toSend = readEntries(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { answers, toSend, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeReleased = (writer: Writer, value: Released): void => {
  writer.unknown(value.unknown, 6, "Released.unknown");
  if (value.toSend !== undefined) {
    const before = writer.used;
    writeEntries(writer, value.toSend);
    writer.message(18, before);
  }
  writer.count(value.answers.length, 256, "Released.answers");

  for (let index = value.answers.length - 1; index >= 0; index -= 1) {
    const item = value.answers[index];

    if (item !== undefined) {
      const before = writer.used;
      writeAnswer(writer, item);
      writer.message(10, before);
    }
  }
};

const readSettledNumber = (reader: Reader, end: number): SettledNumber => {
  let number: number = 0;
  let digest: Uint8Array = NO_BYTES;
  let outcome: SettledNumberOutcome = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        number = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        digest = reader.bytes(end, 32, 32);
        break;
      case 26:
        seen = reader.once(seen, 24, 8, start);
        outcome = { case: "saved", value: readSaved(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 24, 16, start);
        outcome = { case: "refused", value: readRefused(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { number, digest, outcome, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeSettledNumber = (writer: Writer, value: SettledNumber): void => {
  writer.unknown(value.unknown, 30, "SettledNumber.unknown");
  switch (value.outcome.case) {
    case "saved": {
      const before = writer.used;
      writeSaved(writer, value.outcome.value);
      writer.message(26, before);
      break;
    }
    case "refused": {
      const before = writer.used;
      writeRefused(writer, value.outcome.value);
      writer.message(34, before);
      break;
    }
    case "unknown":
      break;
  }
  {
    writer.bytes(18, value.digest, 32, 32, "SettledNumber.digest");
  }
  {
    writer.unsigned(8, value.number, 1, 9007199254740991, "SettledNumber.number");
  }
};

const readClientRecord = (reader: Reader, end: number): ClientRecord => {
  let clientId: string = "";
  let floor: number = 0;
  const settled: SettledNumber[] = [];
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        clientId = reader.text(end, 1, 64);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        floor = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 26:
        reader.room(settled.length, 1000000, start);
        settled.push(readSettledNumber(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { clientId, floor, settled, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeClientRecord = (writer: Writer, value: ClientRecord): void => {
  writer.unknown(value.unknown, 14, "ClientRecord.unknown");
  writer.count(value.settled.length, 1000000, "ClientRecord.settled");

  for (let index = value.settled.length - 1; index >= 0; index -= 1) {
    const item = value.settled[index];

    if (item !== undefined) {
      const before = writer.used;
      writeSettledNumber(writer, item);
      writer.message(26, before);
    }
  }
  {
    writer.unsigned(16, value.floor, 1, 9007199254740991, "ClientRecord.floor");
  }
  {
    writer.text(10, value.clientId, 1, 64, "ClientRecord.clientId");
  }
};

const readView = (reader: Reader, end: number): View => {
  let head: number = 0;
  const objects: CanvasObject[] = [];
  const deletedIds: string[] = [];
  const clients: ClientRecord[] = [];
  let more: boolean = false;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        head = reader.unsigned(end, 0, 9007199254740991);
        break;
      case 18:
        reader.room(objects.length, 1000000, start);
        objects.push(readCanvasObject(reader, reader.message(end, 9007199254740991)));
        break;
      case 26:
        reader.room(deletedIds.length, 2000000, start);
        deletedIds.push(reader.text(end, 1, 64));
        break;
      case 34:
        reader.room(clients.length, 1000000, start);
        clients.push(readClientRecord(reader, reader.message(end, 9007199254740991)));
        break;
      case 40:
        seen = reader.once(seen, 32, 32, start);
        more = reader.unsigned(end, 0, 1) === 1;
        break;
      default:
        reader.skip(key, 62, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { head, objects, deletedIds, clients, more, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeView = (writer: Writer, value: View): void => {
  writer.unknown(value.unknown, 62, "View.unknown");
  if (value.more) {
    writer.flag(40, value.more);
  }
  writer.count(value.clients.length, 1000000, "View.clients");

  for (let index = value.clients.length - 1; index >= 0; index -= 1) {
    const item = value.clients[index];

    if (item !== undefined) {
      const before = writer.used;
      writeClientRecord(writer, item);
      writer.message(34, before);
    }
  }
  writer.count(value.deletedIds.length, 2000000, "View.deletedIds");

  for (let index = value.deletedIds.length - 1; index >= 0; index -= 1) {
    const item = value.deletedIds[index];

    if (item !== undefined) {
      writer.text(26, item, 1, 64, "View.deletedIds");
    }
  }
  writer.count(value.objects.length, 1000000, "View.objects");

  for (let index = value.objects.length - 1; index >= 0; index -= 1) {
    const item = value.objects[index];

    if (item !== undefined) {
      const before = writer.used;
      writeCanvasObject(writer, item);
      writer.message(18, before);
    }
  }
  if (value.head !== 0) {
    writer.unsigned(8, value.head, 0, 9007199254740991, "View.head");
  }
};

const readShown = (reader: Reader, end: number): Shown => {
  const objects: CanvasObject[] = [];
  let more: boolean = false;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(objects.length, 1000000, start);
        objects.push(readCanvasObject(reader, reader.message(end, 9007199254740991)));
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        more = reader.unsigned(end, 0, 1) === 1;
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { objects, more, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeShown = (writer: Writer, value: Shown): void => {
  writer.unknown(value.unknown, 6, "Shown.unknown");
  if (value.more) {
    writer.flag(16, value.more);
  }
  writer.count(value.objects.length, 1000000, "Shown.objects");

  for (let index = value.objects.length - 1; index >= 0; index -= 1) {
    const item = value.objects[index];

    if (item !== undefined) {
      const before = writer.used;
      writeCanvasObject(writer, item);
      writer.message(10, before);
    }
  }
};

const readCoreOutput = (reader: Reader, end: number): CoreOutput => {
  let kind: CoreOutputKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 126, 2, start);
        kind = { case: "done", value: readDone(reader, reader.message(end, 9007199254740991)) };
        break;
      case 18:
        seen = reader.once(seen, 126, 4, start);
        kind = { case: "toStore", value: readBatch(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 126, 8, start);
        kind = { case: "released", value: readReleased(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 126, 16, start);
        kind = { case: "view", value: readView(reader, reader.message(end, 4194304)) };
        break;
      case 42:
        seen = reader.once(seen, 126, 32, start);
        kind = { case: "shown", value: readShown(reader, reader.message(end, 4194304)) };
        break;
      case 48:
        seen = reader.once(seen, 126, 64, start);
        kind = { case: "fault", value: reader.unsigned(end, 1, 2147483647) };
        break;
      default:
        reader.skip(key, 126, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeCoreOutput = (writer: Writer, value: CoreOutput): void => {
  writer.unknown(value.unknown, 126, "CoreOutput.unknown");
  switch (value.kind.case) {
    case "done": {
      const before = writer.used;
      writeDone(writer, value.kind.value);
      writer.message(10, before);
      break;
    }
    case "toStore": {
      const before = writer.used;
      writeBatch(writer, value.kind.value);
      writer.message(18, before);
      break;
    }
    case "released": {
      const before = writer.used;
      writeReleased(writer, value.kind.value);
      writer.message(26, before);
      break;
    }
    case "view": {
      const before = writer.used;
      const outer = writer.narrow(4194304, "too_long", "CoreOutput.view");
      writeView(writer, value.kind.value);
      writer.widen(outer);
      writer.message(34, before);
      break;
    }
    case "shown": {
      const before = writer.used;
      const outer = writer.narrow(4194304, "too_long", "CoreOutput.shown");
      writeShown(writer, value.kind.value);
      writer.widen(outer);
      writer.message(42, before);
      break;
    }
    case "fault": {
      writer.unsigned(48, value.kind.value, 1, 2147483647, "CoreOutput.fault");
      break;
    }
    case "unknown":
      break;
  }
};

const readHello = (reader: Reader, end: number): Hello => {
  let protocol: number = 0;
  let clientId: string = "";
  let historyId: string = "";
  let position: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        protocol = reader.unsigned(end, 1, 4294967295);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        clientId = reader.text(end, 0, 64);
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        historyId = reader.text(end, 0, 64);
        break;
      case 32:
        seen = reader.once(seen, 16, 16, start);
        position = reader.unsigned(end, 0, 9007199254740991);
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { protocol, clientId, historyId, position, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeHello = (writer: Writer, value: Hello): void => {
  writer.unknown(value.unknown, 30, "Hello.unknown");
  if (value.position !== 0) {
    writer.unsigned(32, value.position, 0, 9007199254740991, "Hello.position");
  }
  if (value.historyId.length > 0) {
    writer.text(26, value.historyId, 0, 64, "Hello.historyId");
  }
  if (value.clientId.length > 0) {
    writer.text(18, value.clientId, 0, 64, "Hello.clientId");
  }
  {
    writer.unsigned(8, value.protocol, 1, 4294967295, "Hello.protocol");
  }
};

const readDragPreview = (reader: Reader, end: number): DragPreview => {
  let objectId: string = "";
  const fields: Field[] = [];
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        objectId = reader.text(end, 1, 64);
        break;
      case 18:
        reader.room(fields.length, 1015, start);
        fields.push(readField(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { objectId, fields, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeDragPreview = (writer: Writer, value: DragPreview): void => {
  writer.unknown(value.unknown, 6, "DragPreview.unknown");
  writer.count(value.fields.length, 1015, "DragPreview.fields");

  for (let index = value.fields.length - 1; index >= 0; index -= 1) {
    const item = value.fields[index];

    if (item !== undefined) {
      const before = writer.used;
      writeField(writer, item);
      writer.message(18, before);
    }
  }
  {
    writer.text(10, value.objectId, 1, 64, "DragPreview.objectId");
  }
};

const readClientMessage = (reader: Reader, end: number): ClientMessage => {
  let oldestOpenEdit: number = 0;
  let kind: ClientMessageKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        oldestOpenEdit = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 18:
        seen = reader.once(seen, 28, 4, start);
        kind = { case: "hello", value: readHello(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 28, 8, start);
        kind = { case: "edit", value: readEdit(reader, reader.message(end, 1048576)) };
        break;
      case 34:
        seen = reader.once(seen, 28, 16, start);
        kind = { case: "drag", value: readDragPreview(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { oldestOpenEdit, kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeClientMessage = (writer: Writer, value: ClientMessage): void => {
  writer.unknown(value.unknown, 30, "ClientMessage.unknown");
  switch (value.kind.case) {
    case "hello": {
      const before = writer.used;
      writeHello(writer, value.kind.value);
      writer.message(18, before);
      break;
    }
    case "edit": {
      const before = writer.used;
      const outer = writer.narrow(1048576, "too_long", "ClientMessage.edit");
      writeEdit(writer, value.kind.value);
      writer.widen(outer);
      writer.message(26, before);
      break;
    }
    case "drag": {
      const before = writer.used;
      writeDragPreview(writer, value.kind.value);
      writer.message(34, before);
      break;
    }
    case "unknown":
      break;
  }
  {
    writer.unsigned(8, value.oldestOpenEdit, 1, 9007199254740991, "ClientMessage.oldestOpenEdit");
  }
};

const readWelcome = (reader: Reader, end: number): Welcome => {
  let you: Author | undefined = undefined;
  let clientId: string = "";
  let historyId: string = "";
  let position: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        you = readAuthor(reader, reader.message(end, 9007199254740991));
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        clientId = reader.text(end, 1, 64);
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        historyId = reader.text(end, 1, 64);
        break;
      case 32:
        seen = reader.once(seen, 16, 16, start);
        position = reader.unsigned(end, 0, 9007199254740991);
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 12) !== 12) return reader.stop("missing", end);
  if (you === undefined) return reader.stop("missing", end);

  return { you, clientId, historyId, position, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeWelcome = (writer: Writer, value: Welcome): void => {
  writer.unknown(value.unknown, 30, "Welcome.unknown");
  if (value.position !== 0) {
    writer.unsigned(32, value.position, 0, 9007199254740991, "Welcome.position");
  }
  {
    writer.text(26, value.historyId, 1, 64, "Welcome.historyId");
  }
  {
    writer.text(18, value.clientId, 1, 64, "Welcome.clientId");
  }
  {
    const before = writer.used;
    writeAuthor(writer, value.you);
    writer.message(10, before);
  }
};

const readPeerDrag = (reader: Reader, end: number): PeerDrag => {
  let author: Author | undefined = undefined;
  let clientId: string = "";
  let drag: DragPreview | undefined = undefined;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        author = readAuthor(reader, reader.message(end, 9007199254740991));
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        clientId = reader.text(end, 1, 64);
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        drag = readDragPreview(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 4) !== 4) return reader.stop("missing", end);
  if (author === undefined) return reader.stop("missing", end);
  if (drag === undefined) return reader.stop("missing", end);

  return { author, clientId, drag, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writePeerDrag = (writer: Writer, value: PeerDrag): void => {
  writer.unknown(value.unknown, 14, "PeerDrag.unknown");
  {
    const before = writer.used;
    writeDragPreview(writer, value.drag);
    writer.message(26, before);
  }
  {
    writer.text(18, value.clientId, 1, 64, "PeerDrag.clientId");
  }
  {
    const before = writer.used;
    writeAuthor(writer, value.author);
    writer.message(10, before);
  }
};

const readReconnect = (reader: Reader, end: number): Reconnect => {
  let reason: ReconnectReason = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        reason = reader.unsigned(end, 1, 2147483647);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { reason, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeReconnect = (writer: Writer, value: Reconnect): void => {
  writer.unknown(value.unknown, 2, "Reconnect.unknown");
  {
    writer.unsigned(8, value.reason, 1, 2147483647, "Reconnect.reason");
  }
};

const readCompressed = (reader: Reader, end: number): Compressed => {
  let size: number = 0;
  let deflate: Uint8Array = NO_BYTES;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        size = reader.unsigned(end, 1, 16777216);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        deflate = reader.bytes(end, 1, 16777216);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { size, deflate, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeCompressed = (writer: Writer, value: Compressed): void => {
  writer.unknown(value.unknown, 6, "Compressed.unknown");
  {
    writer.bytes(18, value.deflate, 1, 16777216, "Compressed.deflate");
  }
  {
    writer.unsigned(8, value.size, 1, 16777216, "Compressed.size");
  }
};

const readServerMessage = (reader: Reader, end: number): ServerMessage => {
  let kind: ServerMessageKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 126, 2, start);
        kind = { case: "welcome", value: readWelcome(reader, reader.message(end, 9007199254740991)) };
        break;
      case 18:
        seen = reader.once(seen, 126, 4, start);
        kind = { case: "entries", value: readEntries(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 126, 8, start);
        kind = { case: "answer", value: readAnswer(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 126, 16, start);
        kind = { case: "reconnect", value: readReconnect(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 126, 32, start);
        kind = { case: "drag", value: readPeerDrag(reader, reader.message(end, 9007199254740991)) };
        break;
      case 50:
        seen = reader.once(seen, 126, 64, start);
        kind = { case: "compressed", value: readCompressed(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 126, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

const writeServerMessage = (writer: Writer, value: ServerMessage): void => {
  writer.unknown(value.unknown, 126, "ServerMessage.unknown");
  switch (value.kind.case) {
    case "welcome": {
      const before = writer.used;
      writeWelcome(writer, value.kind.value);
      writer.message(10, before);
      break;
    }
    case "entries": {
      const before = writer.used;
      writeEntries(writer, value.kind.value);
      writer.message(18, before);
      break;
    }
    case "answer": {
      const before = writer.used;
      writeAnswer(writer, value.kind.value);
      writer.message(26, before);
      break;
    }
    case "reconnect": {
      const before = writer.used;
      writeReconnect(writer, value.kind.value);
      writer.message(34, before);
      break;
    }
    case "drag": {
      const before = writer.used;
      writePeerDrag(writer, value.kind.value);
      writer.message(42, before);
      break;
    }
    case "compressed": {
      const before = writer.used;
      writeCompressed(writer, value.kind.value);
      writer.message(50, before);
      break;
    }
    case "unknown":
      break;
  }
};

const hasUnknownNothing = (value: Nothing): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

const hasUnknownValue = (value: Value): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "nothing" && hasUnknownNothing(value.kind.value));

const hasUnknownKindValue = (value: Value): boolean =>
  value.kind.case === "unknown";

const hasUnknownAuthor = (value: Author): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

const hasUnknownField = (value: Field): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownValue(value.value);

const hasUnknownKindField = (value: Field): boolean =>
  hasUnknownKindValue(value.value);

const hasUnknownStoredField = (value: StoredField): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownValue(value.value) ||
  hasUnknownAuthor(value.writer);

const hasUnknownKindStoredField = (value: StoredField): boolean =>
  hasUnknownKindValue(value.value);

const hasUnknownCanvasObject = (value: CanvasObject): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.fields.some(hasUnknownStoredField);

const hasUnknownKindCanvasObject = (value: CanvasObject): boolean =>
  value.fields.some(hasUnknownKindStoredField);

const hasUnknownCreate = (value: Create): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.fields.some(hasUnknownField);

const hasUnknownKindCreate = (value: Create): boolean =>
  value.fields.some(hasUnknownKindField);

const hasUnknownSetField = (value: SetField): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownField(value.field);

const hasUnknownKindSetField = (value: SetField): boolean =>
  hasUnknownKindField(value.field);

const hasUnknownDelete = (value: Delete): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

const hasUnknownChange = (value: Change): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "create" && hasUnknownCreate(value.kind.value)) ||
  (value.kind.case === "setField" && hasUnknownSetField(value.kind.value)) ||
  (value.kind.case === "delete" && hasUnknownDelete(value.kind.value));

const hasUnknownKindChange = (value: Change): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "create" && hasUnknownKindCreate(value.kind.value)) ||
  (value.kind.case === "setField" && hasUnknownKindSetField(value.kind.value));

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. */
export const hasUnknownEdit = (value: Edit): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.changes.some(hasUnknownChange);

/** Whether a oneof or an enum in here has a value that this schema does not have. */
export const hasUnknownKindEdit = (value: Edit): boolean =>
  value.changes.some(hasUnknownKindChange);

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. */
export const hasUnknownEditContent = (value: EditContent): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.changes.some(hasUnknownChange);

/** Whether a oneof or an enum in here has a value that this schema does not have. */
export const hasUnknownKindEditContent = (value: EditContent): boolean =>
  value.changes.some(hasUnknownKindChange);

const hasUnknownFieldSet = (value: FieldSet): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownField(value.field) ||
  hasUnknownValue(value.replaced) ||
  (value.replacedWriter !== undefined && hasUnknownAuthor(value.replacedWriter));

const hasUnknownKindFieldSet = (value: FieldSet): boolean =>
  hasUnknownKindField(value.field) ||
  hasUnknownKindValue(value.replaced);

const hasUnknownDeleted = (value: Deleted): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownCanvasObject(value.object);

const hasUnknownKindDeleted = (value: Deleted): boolean =>
  hasUnknownKindCanvasObject(value.object);

const hasUnknownStoredChange = (value: StoredChange): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "created" && hasUnknownCreate(value.kind.value)) ||
  (value.kind.case === "fieldSet" && hasUnknownFieldSet(value.kind.value)) ||
  (value.kind.case === "deleted" && hasUnknownDeleted(value.kind.value));

const hasUnknownKindStoredChange = (value: StoredChange): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "created" && hasUnknownKindCreate(value.kind.value)) ||
  (value.kind.case === "fieldSet" && hasUnknownKindFieldSet(value.kind.value)) ||
  (value.kind.case === "deleted" && hasUnknownKindDeleted(value.kind.value));

/** Whether a oneof or an enum in here has a value that this schema does not have. */
export const hasUnknownKindEntry = (value: Entry): boolean =>
  value.changes.some(hasUnknownKindStoredChange);

const hasUnknownEntries = (value: Entries): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

const hasUnknownSaved = (value: Saved): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

const hasUnknownForgotten = (value: Forgotten): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

const hasUnknownRefused = (value: Refused): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownRefusalReason(value.reason);

const hasUnknownKindRefused = (value: Refused): boolean =>
  !isKnownRefusalReason(value.reason);

const hasUnknownAnswer = (value: Answer): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.outcome.case === "unknown" ||
  (value.outcome.case === "saved" && hasUnknownSaved(value.outcome.value)) ||
  (value.outcome.case === "refused" && hasUnknownRefused(value.outcome.value)) ||
  (value.outcome.case === "forgotten" && hasUnknownForgotten(value.outcome.value));

const hasUnknownKindAnswer = (value: Answer): boolean =>
  value.outcome.case === "unknown" ||
  (value.outcome.case === "refused" && hasUnknownKindRefused(value.outcome.value));

const hasUnknownProposal = (value: Proposal): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownAuthor(value.author);

const hasUnknownDecide = (value: Decide): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.proposals.some(hasUnknownProposal);

const hasUnknownStored = (value: Stored): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

const hasUnknownDropped = (value: Dropped): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownDropReason(value.reason);

const hasUnknownKindDropped = (value: Dropped): boolean =>
  !isKnownDropReason(value.reason);

const hasUnknownShowOpenEdits = (value: ShowOpenEdits): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.proposals.some(hasUnknownProposal);

const hasUnknownRead = (value: Read): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownStateCopy(value.copy);

const hasUnknownKindRead = (value: Read): boolean =>
  !isKnownStateCopy(value.copy);

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. It does not look into Edit. */
export const hasUnknownCoreInput = (value: CoreInput): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "load" && hasUnknownEntries(value.kind.value)) ||
  (value.kind.case === "decide" && hasUnknownDecide(value.kind.value)) ||
  (value.kind.case === "stored" && hasUnknownStored(value.kind.value)) ||
  (value.kind.case === "dropped" && hasUnknownDropped(value.kind.value)) ||
  (value.kind.case === "preview" && hasUnknownShowOpenEdits(value.kind.value)) ||
  (value.kind.case === "read" && hasUnknownRead(value.kind.value));

/** Whether a oneof or an enum in here has a value that this schema does not have. It does not look into Edit. */
export const hasUnknownKindCoreInput = (value: CoreInput): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "dropped" && hasUnknownKindDropped(value.kind.value)) ||
  (value.kind.case === "read" && hasUnknownKindRead(value.kind.value));

const hasUnknownDone = (value: Done): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

const hasUnknownBatch = (value: Batch): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

const hasUnknownReleased = (value: Released): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.answers.some(hasUnknownAnswer) ||
  (value.toSend !== undefined && hasUnknownEntries(value.toSend));

const hasUnknownKindReleased = (value: Released): boolean =>
  value.answers.some(hasUnknownKindAnswer);

const hasUnknownSettledNumber = (value: SettledNumber): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.outcome.case === "unknown" ||
  (value.outcome.case === "saved" && hasUnknownSaved(value.outcome.value)) ||
  (value.outcome.case === "refused" && hasUnknownRefused(value.outcome.value));

const hasUnknownKindSettledNumber = (value: SettledNumber): boolean =>
  value.outcome.case === "unknown" ||
  (value.outcome.case === "refused" && hasUnknownKindRefused(value.outcome.value));

const hasUnknownClientRecord = (value: ClientRecord): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.settled.some(hasUnknownSettledNumber);

const hasUnknownKindClientRecord = (value: ClientRecord): boolean =>
  value.settled.some(hasUnknownKindSettledNumber);

const hasUnknownView = (value: View): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.objects.some(hasUnknownCanvasObject) ||
  value.clients.some(hasUnknownClientRecord);

const hasUnknownKindView = (value: View): boolean =>
  value.objects.some(hasUnknownKindCanvasObject) ||
  value.clients.some(hasUnknownKindClientRecord);

const hasUnknownShown = (value: Shown): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.objects.some(hasUnknownCanvasObject);

const hasUnknownKindShown = (value: Shown): boolean =>
  value.objects.some(hasUnknownKindCanvasObject);

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. */
export const hasUnknownCoreOutput = (value: CoreOutput): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "done" && hasUnknownDone(value.kind.value)) ||
  (value.kind.case === "toStore" && hasUnknownBatch(value.kind.value)) ||
  (value.kind.case === "released" && hasUnknownReleased(value.kind.value)) ||
  (value.kind.case === "view" && hasUnknownView(value.kind.value)) ||
  (value.kind.case === "shown" && hasUnknownShown(value.kind.value)) ||
  (value.kind.case === "fault" && !isKnownFault(value.kind.value));

/** Whether a oneof or an enum in here has a value that this schema does not have. */
export const hasUnknownKindCoreOutput = (value: CoreOutput): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "released" && hasUnknownKindReleased(value.kind.value)) ||
  (value.kind.case === "view" && hasUnknownKindView(value.kind.value)) ||
  (value.kind.case === "shown" && hasUnknownKindShown(value.kind.value)) ||
  (value.kind.case === "fault" && !isKnownFault(value.kind.value));

const hasUnknownHello = (value: Hello): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

const hasUnknownDragPreview = (value: DragPreview): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.fields.some(hasUnknownField);

const hasUnknownKindDragPreview = (value: DragPreview): boolean =>
  value.fields.some(hasUnknownKindField);

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. It does not look into Edit. */
export const hasUnknownClientMessage = (value: ClientMessage): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "hello" && hasUnknownHello(value.kind.value)) ||
  (value.kind.case === "drag" && hasUnknownDragPreview(value.kind.value));

/** Whether a oneof or an enum in here has a value that this schema does not have. It does not look into Edit. */
export const hasUnknownKindClientMessage = (value: ClientMessage): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "drag" && hasUnknownKindDragPreview(value.kind.value));

const hasUnknownWelcome = (value: Welcome): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownAuthor(value.you);

const hasUnknownPeerDrag = (value: PeerDrag): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownAuthor(value.author) ||
  hasUnknownDragPreview(value.drag);

const hasUnknownKindPeerDrag = (value: PeerDrag): boolean =>
  hasUnknownKindDragPreview(value.drag);

const hasUnknownReconnect = (value: Reconnect): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownReconnectReason(value.reason);

const hasUnknownKindReconnect = (value: Reconnect): boolean =>
  !isKnownReconnectReason(value.reason);

const hasUnknownCompressed = (value: Compressed): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. */
export const hasUnknownServerMessage = (value: ServerMessage): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "welcome" && hasUnknownWelcome(value.kind.value)) ||
  (value.kind.case === "entries" && hasUnknownEntries(value.kind.value)) ||
  (value.kind.case === "answer" && hasUnknownAnswer(value.kind.value)) ||
  (value.kind.case === "reconnect" && hasUnknownReconnect(value.kind.value)) ||
  (value.kind.case === "drag" && hasUnknownPeerDrag(value.kind.value)) ||
  (value.kind.case === "compressed" && hasUnknownCompressed(value.kind.value));

/** Whether a oneof or an enum in here has a value that this schema does not have. */
export const hasUnknownKindServerMessage = (value: ServerMessage): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "answer" && hasUnknownKindAnswer(value.kind.value)) ||
  (value.kind.case === "reconnect" && hasUnknownKindReconnect(value.kind.value)) ||
  (value.kind.case === "drag" && hasUnknownKindPeerDrag(value.kind.value));

const itemsInCreate = (value: Create): number =>
  value.fields.length;

const itemsInChange = (value: Change): number =>
  (value.kind.case === "create" ? itemsInCreate(value.kind.value) : 0);

/** How many items this has against the limit in `maxItems`. */
export const itemsInEdit = (value: Edit): number =>
  total(value.changes, itemsInChange);

/** How many items this has against the limit in `maxItems`. */
export const itemsInEditContent = (value: EditContent): number =>
  total(value.changes, itemsInChange);

const itemsInCanvasObject = (value: CanvasObject): number =>
  value.fields.length;

const itemsInDeleted = (value: Deleted): number =>
  itemsInCanvasObject(value.object);

const itemsInStoredChange = (value: StoredChange): number =>
  (value.kind.case === "created" ? itemsInCreate(value.kind.value) : 0) +
  (value.kind.case === "deleted" ? itemsInDeleted(value.kind.value) : 0);

/** How many items this has against the limit in `maxItems`. */
export const itemsInEntry = (value: Entry): number =>
  total(value.changes, itemsInStoredChange);

const itemsInEntries = (value: Entries): number =>
  value.entries.length;

const itemsInProposal = (value: Proposal): number =>
  itemsInEdit(value.edit);

const itemsInDecide = (value: Decide): number =>
  total(value.proposals, itemsInProposal);

const itemsInShowOpenEdits = (value: ShowOpenEdits): number =>
  total(value.proposals, itemsInProposal);

/** How many items this has against the limit in `maxItems`. */
export const itemsInCoreInput = (value: CoreInput): number =>
  (value.kind.case === "load" ? itemsInEntries(value.kind.value) : 0) +
  (value.kind.case === "decide" ? itemsInDecide(value.kind.value) : 0) +
  (value.kind.case === "preview" ? itemsInShowOpenEdits(value.kind.value) : 0);

export const encodeEdit = (value: Edit): Encoded =>
  encode(value, 1048576, "Edit", writeEdit);

export const decodeEdit = (data: Uint8Array): Decoded<Edit> =>
  decode(data, 1048576, readEdit);

export const encodeEditContent = (value: EditContent): Encoded =>
  encode(value, 1048576, "EditContent", writeEditContent);

export const decodeEditContent = (data: Uint8Array): Decoded<EditContent> =>
  decode(data, 1048576, readEditContent);

export const encodeEntry = (value: Entry): Encoded =>
  encode(value, 8388608, "Entry", writeEntry);

export const decodeEntry = (data: Uint8Array): Decoded<Entry> =>
  decode(data, 8388608, readEntry, false);

export const encodeCoreInput = (value: CoreInput): Encoded =>
  encode(value, 33555456, "CoreInput", writeCoreInput);

export const decodeCoreInput = (data: Uint8Array): Decoded<CoreInput> =>
  decode(data, 33555456, readCoreInput);

export const encodeCoreOutput = (value: CoreOutput): Encoded =>
  encode(value, 301989888, "CoreOutput", writeCoreOutput);

export const decodeCoreOutput = (data: Uint8Array): Decoded<CoreOutput> =>
  decode(data, 301989888, readCoreOutput);

export const encodeClientMessage = (value: ClientMessage): Encoded =>
  encode(value, 1052672, "ClientMessage", writeClientMessage);

export const decodeClientMessage = (data: Uint8Array): Decoded<ClientMessage> =>
  decode(data, 1052672, readClientMessage);

export const encodeServerMessage = (value: ServerMessage): Encoded =>
  encode(value, 16777216, "ServerMessage", writeServerMessage);

export const decodeServerMessage = (data: Uint8Array): Decoded<ServerMessage> =>
  decode(data, 16777216, readServerMessage);
