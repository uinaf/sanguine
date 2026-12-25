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
  entry: 4194304,
  clientMessage: 1052672,
  serverMessage: 16777216,
} as const;

/** Most items in all lists of one message, together. The codec checks them. */
export const maxItems = {
  edit: 4076,
  editContent: 4076,
  entry: 8153,
} as const;

/** Most levels of a tree, 1 for one at the top. The core checks them. */
export const maxLevels = {
  canvasObject: 64,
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
  /** The object does not lie where the edit says that the person saw it. */
  moved: 14,
  parentDeleted: 15,
  parentMissing: 16,
  wouldLoop: 17,
  tooDeep: 18,
  hasChildren: 19,
} as const;

/** Also holds numbers that a newer peer sends. */
export type RefusalReason = number;

export const isKnownRefusalReason = (value: number): value is (typeof RefusalReason)[keyof typeof RefusalReason] =>
  Number.isInteger(value) && value >= 0 && value < 20;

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

/** Who acted. The server sets it. A client only repeats what its welcome says, for its own guess. Two are the same only if every part is equal. */
export interface Author {
  /** The person, or the agent itself. */
  readonly id: string;
  /** Absent for a person who works by hand. */
  readonly agent?: Agent | undefined;
  readonly unknown?: Uint8Array | undefined;
}

export interface Agent {
  /** The host never uses one twice on a canvas. The core does not check that. */
  readonly run: number;
  /** The person who is responsible for the agent. */
  readonly personId: string;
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
  /** The place of the writer in the list of writers of the message around it. The first one is 1. */
  readonly writer: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface Place {
  /** Empty means the canvas itself. An object id has at least one byte. */
  readonly parentId: string;
  /** Sorts the children of one parent byte by byte, and equal keys by object id. */
  readonly order: Uint8Array;
  readonly unknown?: Uint8Array | undefined;
}

/** Whole numbers of 1/64 pixel, counted from the parent's own point. With this limit and max_levels of CanvasObject, the sum of all points up to the canvas is exact in JavaScript. */
export interface Point {
  readonly x: number;
  readonly y: number;
  readonly unknown?: Uint8Array | undefined;
}

/** An object as the canvas holds it. Fields are sorted by the bytes of their names. Its size limit holds for every edit and also for every entry that is loaded. */
export interface CanvasObject {
  readonly id: string;
  readonly type: string;
  readonly fields: readonly StoredField[];
  readonly place: Place;
  readonly placeWriter: number;
  readonly point: Point;
  readonly pointWriter: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface Create {
  readonly objectId: string;
  readonly type: string;
  readonly fields: readonly Field[];
  readonly place: Place;
  readonly point: Point;
  readonly unknown?: Uint8Array | undefined;
}

export interface SetField {
  readonly objectId: string;
  readonly field: Field;
  readonly unknown?: Uint8Array | undefined;
}

export interface Delete {
  readonly objectId: string;
  readonly from: From;
  readonly unknown?: Uint8Array | undefined;
}

/** The parent that the person saw. Empty means the canvas itself. */
export interface From {
  readonly parentId: string;
  readonly unknown?: Uint8Array | undefined;
}

export interface SetPoint {
  readonly objectId: string;
  readonly from: From;
  readonly point: Point;
  readonly unknown?: Uint8Array | undefined;
}

export interface SetOrder {
  readonly objectId: string;
  readonly from: From;
  readonly order: Uint8Array;
  readonly unknown?: Uint8Array | undefined;
}

/** Into another parent. Inside one parent, a client sends SetPoint or SetOrder. */
export interface Move {
  readonly objectId: string;
  readonly from?: From | undefined;
  readonly place: Place;
  readonly point: Point;
  readonly unknown?: Uint8Array | undefined;
}

export type ChangeKind =
  | { readonly case: "create"; readonly value: Create }
  | { readonly case: "setField"; readonly value: SetField }
  | { readonly case: "delete"; readonly value: Delete }
  | { readonly case: "move"; readonly value: Move }
  | { readonly case: "setPoint"; readonly value: SetPoint }
  | { readonly case: "setOrder"; readonly value: SetOrder }
  | { readonly case: "unknown" };

export interface Change {
  readonly kind: ChangeKind;
  readonly unknown?: Uint8Array | undefined;
}

/** Saved as a whole or refused as a whole. The core refuses it with unknown_kind if has_unknown finds anything in it.  Its items are its changes and the fields of the objects that it creates. By the size formula in model/SPEC.md, an edit with more changes or items than the limits here has an entry above max_size, and an object with more fields is above its own limit, so neither could ever be saved. The client's own codec refuses to write it. The client then tells the person that the change is too large and never adds it to the open edits. */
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
  /** As in StoredField. 0 when nobody had written the field. */
  readonly replacedWriter: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface PointSet {
  readonly objectId: string;
  readonly point: Point;
  readonly replaced: Point;
  readonly replacedWriter: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface OrderSet {
  readonly objectId: string;
  readonly order: Uint8Array;
  readonly replaced: Uint8Array;
  readonly replacedWriter: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface Moved {
  readonly objectId: string;
  readonly place: Place;
  readonly point: Point;
  readonly replacedPlace: Place;
  readonly replacedPlaceWriter: number;
  readonly replacedPoint: Point;
  readonly replacedPointWriter: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface Ancestor {
  readonly id: string;
  readonly point: Point;
  readonly unknown?: Uint8Array | undefined;
}

export interface Deleted {
  readonly object: CanvasObject;
  /** From the parent up to the top, as they were when the object was deleted. An undo needs them. */
  readonly ancestors: readonly Ancestor[];
  readonly unknown?: Uint8Array | undefined;
}

export type StoredChangeKind =
  | { readonly case: "created"; readonly value: Create }
  | { readonly case: "fieldSet"; readonly value: FieldSet }
  | { readonly case: "deleted"; readonly value: Deleted }
  /** 7 is for shared text. An undo has a kind of entry of its own. */
  | { readonly case: "moved"; readonly value: Moved }
  | { readonly case: "pointSet"; readonly value: PointSet }
  | { readonly case: "orderSet"; readonly value: OrderSet }
  | { readonly case: "unknown" };

export interface StoredChange {
  /** No case means a change that this peer does not know. It must not apply the entry. */
  readonly kind: StoredChangeKind;
  readonly unknown?: Uint8Array | undefined;
}

export type EntryKind =
  | { readonly case: "edit"; readonly value: SavedEdit }
  | { readonly case: "unknown" };

/** One line of the log. Entries carries its position. An unknown field in it has no meaning for this format, so the reader does not keep it. An unknown kind of entry, change or value is BAD_ENTRY, and has_unknown_kind finds it.  Reading an entry takes at most three times its bytes and 1.5 KiB for each item, so any entry takes less than 32 MiB. */
export interface Entry {
  /** Version of the meaning of an entry. Always field 1. Every change that an older reader would misunderstand raises it. This file is 3. */
  readonly format: number;
  /** Everybody whom this entry names, each once, in the order of the first use. In an edit, the first one made it. */
  readonly writers: readonly Author[];
  /** Milliseconds since 1970 in UTC. The host never gives an older time than in the entry before. The core does not check that and takes an older one. Only the position gives the order. */
  readonly savedAt: number;
  /** No case means a kind that this peer does not know. It must not apply the entry. */
  readonly kind: EntryKind;
  readonly unknown?: Uint8Array | undefined;
}

export interface SavedEdit {
  readonly clientId: string;
  readonly number: number;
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

export interface Hello {
  /** The protocol that the client speaks. This file is 3. */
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

/** An edit had no answer for a while, perhaps because its packet was lost. TCP notices that late when nothing follows the packet, so the client sends this after it. The server answers with Pong as soon as it reads this, and does not wait for an edit that is still being stored. */
export interface Ping {
  readonly unknown?: Uint8Array | undefined;
}

export type ClientMessageKind =
  | { readonly case: "hello"; readonly value: Hello }
  | { readonly case: "edit"; readonly value: Edit }
  | { readonly case: "drag"; readonly value: DragPreview }
  | { readonly case: "ping"; readonly value: Ping }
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

/** The answer to Ping. It says nothing about any edit. */
export interface Pong {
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
  | { readonly case: "pong"; readonly value: Pong }
  | { readonly case: "unknown" };

export interface ServerMessage {
  readonly kind: ServerMessageKind;
  readonly unknown?: Uint8Array | undefined;
}

export const readNothing = (reader: Reader, end: number): Nothing => {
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

export const writeNothing = (writer: Writer, value: Nothing): void => {
  writer.unknown(value.unknown, 0, "Nothing.unknown");
};

export const readValue = (reader: Reader, end: number): Value => {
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
        kind = { case: "whole", value: reader.signed(end, 9007199254740991) };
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

export const writeValue = (writer: Writer, value: Value): void => {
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
      writer.signed(24, value.kind.value, 9007199254740991, "Value.whole");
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

export const readAuthor = (reader: Reader, end: number): Author => {
  let id: string = "";
  let agent: Agent | undefined = undefined;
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
        agent = readAgent(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { id, agent, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeAuthor = (writer: Writer, value: Author): void => {
  writer.unknown(value.unknown, 6, "Author.unknown");
  if (value.agent !== undefined) {
    const before = writer.used;
    writeAgent(writer, value.agent);
    writer.message(18, before);
  }
  {
    writer.text(10, value.id, 1, 64, "Author.id");
  }
};

export const readAgent = (reader: Reader, end: number): Agent => {
  let run: number = 0;
  let personId: string = "";
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        run = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        personId = reader.text(end, 1, 64);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { run, personId, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeAgent = (writer: Writer, value: Agent): void => {
  writer.unknown(value.unknown, 6, "Agent.unknown");
  {
    writer.text(18, value.personId, 1, 64, "Agent.personId");
  }
  {
    writer.unsigned(8, value.run, 1, 9007199254740991, "Agent.run");
  }
};

export const readField = (reader: Reader, end: number): Field => {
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

export const writeField = (writer: Writer, value: Field): void => {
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

export const readStoredField = (reader: Reader, end: number): StoredField => {
  let name: string = "";
  let value: Value | undefined = undefined;
  let writer: number = 0;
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
      case 24:
        seen = reader.once(seen, 8, 8, start);
        writer = reader.unsigned(end, 1, 4294967295);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 10) !== 10) return reader.stop("missing", end);
  if (value === undefined) return reader.stop("missing", end);

  return { name, value, writer, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeStoredField = (writer: Writer, value: StoredField): void => {
  writer.unknown(value.unknown, 14, "StoredField.unknown");
  {
    writer.unsigned(24, value.writer, 1, 4294967295, "StoredField.writer");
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

export const readPlace = (reader: Reader, end: number): Place => {
  let parentId: string = "";
  let order: Uint8Array = NO_BYTES;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        parentId = reader.text(end, 0, 64);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        order = reader.bytes(end, 1, 64);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 4) !== 4) return reader.stop("missing", end);

  return { parentId, order, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writePlace = (writer: Writer, value: Place): void => {
  writer.unknown(value.unknown, 6, "Place.unknown");
  {
    writer.bytes(18, value.order, 1, 64, "Place.order");
  }
  if (value.parentId.length > 0) {
    writer.text(10, value.parentId, 0, 64, "Place.parentId");
  }
};

export const readPoint = (reader: Reader, end: number): Point => {
  let x: number = 0;
  let y: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        x = reader.signed(end, 140737488355327);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        y = reader.signed(end, 140737488355327);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { x, y, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writePoint = (writer: Writer, value: Point): void => {
  writer.unknown(value.unknown, 6, "Point.unknown");
  if (value.y !== 0) {
    writer.signed(16, value.y, 140737488355327, "Point.y");
  }
  if (value.x !== 0) {
    writer.signed(8, value.x, 140737488355327, "Point.x");
  }
};

export const readCanvasObject = (reader: Reader, end: number): CanvasObject => {
  let id: string = "";
  let type: string = "";
  const fields: StoredField[] = [];
  let place: Place | undefined = undefined;
  let placeWriter: number = 0;
  let point: Point | undefined = undefined;
  let pointWriter: number = 0;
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
        reader.room(fields.length, 1014, start);
        fields.push(readStoredField(reader, reader.message(end, 9007199254740991)));
        break;
      case 34:
        seen = reader.once(seen, 16, 16, start);
        place = readPlace(reader, reader.message(end, 9007199254740991));
        break;
      case 40:
        seen = reader.once(seen, 32, 32, start);
        placeWriter = reader.unsigned(end, 1, 4294967295);
        break;
      case 50:
        seen = reader.once(seen, 64, 64, start);
        point = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      case 56:
        seen = reader.once(seen, 128, 128, start);
        pointWriter = reader.unsigned(end, 1, 4294967295);
        break;
      default:
        reader.skip(key, 254, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 166) !== 166) return reader.stop("missing", end);
  if (place === undefined) return reader.stop("missing", end);
  if (point === undefined) return reader.stop("missing", end);

  return { id, type, fields, place, placeWriter, point, pointWriter, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeCanvasObject = (writer: Writer, value: CanvasObject): void => {
  writer.unknown(value.unknown, 254, "CanvasObject.unknown");
  {
    writer.unsigned(56, value.pointWriter, 1, 4294967295, "CanvasObject.pointWriter");
  }
  {
    const before = writer.used;
    writePoint(writer, value.point);
    writer.message(50, before);
  }
  {
    writer.unsigned(40, value.placeWriter, 1, 4294967295, "CanvasObject.placeWriter");
  }
  {
    const before = writer.used;
    writePlace(writer, value.place);
    writer.message(34, before);
  }
  writer.count(value.fields.length, 1014, "CanvasObject.fields");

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

export const readCreate = (reader: Reader, end: number): Create => {
  let objectId: string = "";
  let type: string = "";
  const fields: Field[] = [];
  let place: Place | undefined = undefined;
  let point: Point | undefined = undefined;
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
        reader.room(fields.length, 1014, start);
        fields.push(readField(reader, reader.message(end, 9007199254740991)));
        break;
      case 34:
        seen = reader.once(seen, 16, 16, start);
        place = readPlace(reader, reader.message(end, 9007199254740991));
        break;
      case 42:
        seen = reader.once(seen, 32, 32, start);
        point = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 62, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);
  if (place === undefined) return reader.stop("missing", end);
  if (point === undefined) return reader.stop("missing", end);

  return { objectId, type, fields, place, point, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeCreate = (writer: Writer, value: Create): void => {
  writer.unknown(value.unknown, 62, "Create.unknown");
  {
    const before = writer.used;
    writePoint(writer, value.point);
    writer.message(42, before);
  }
  {
    const before = writer.used;
    writePlace(writer, value.place);
    writer.message(34, before);
  }
  writer.count(value.fields.length, 1014, "Create.fields");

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

export const readSetField = (reader: Reader, end: number): SetField => {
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

export const writeSetField = (writer: Writer, value: SetField): void => {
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

export const readDelete = (reader: Reader, end: number): Delete => {
  let objectId: string = "";
  let from: From | undefined = undefined;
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
        from = readFrom(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);
  if (from === undefined) return reader.stop("missing", end);

  return { objectId, from, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeDelete = (writer: Writer, value: Delete): void => {
  writer.unknown(value.unknown, 6, "Delete.unknown");
  {
    const before = writer.used;
    writeFrom(writer, value.from);
    writer.message(18, before);
  }
  {
    writer.text(10, value.objectId, 1, 64, "Delete.objectId");
  }
};

export const readFrom = (reader: Reader, end: number): From => {
  let parentId: string = "";
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        parentId = reader.text(end, 0, 64);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { parentId, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeFrom = (writer: Writer, value: From): void => {
  writer.unknown(value.unknown, 2, "From.unknown");
  if (value.parentId.length > 0) {
    writer.text(10, value.parentId, 0, 64, "From.parentId");
  }
};

export const readSetPoint = (reader: Reader, end: number): SetPoint => {
  let objectId: string = "";
  let from: From | undefined = undefined;
  let point: Point | undefined = undefined;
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
        from = readFrom(reader, reader.message(end, 9007199254740991));
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        point = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);
  if (from === undefined) return reader.stop("missing", end);
  if (point === undefined) return reader.stop("missing", end);

  return { objectId, from, point, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSetPoint = (writer: Writer, value: SetPoint): void => {
  writer.unknown(value.unknown, 14, "SetPoint.unknown");
  {
    const before = writer.used;
    writePoint(writer, value.point);
    writer.message(26, before);
  }
  {
    const before = writer.used;
    writeFrom(writer, value.from);
    writer.message(18, before);
  }
  {
    writer.text(10, value.objectId, 1, 64, "SetPoint.objectId");
  }
};

export const readSetOrder = (reader: Reader, end: number): SetOrder => {
  let objectId: string = "";
  let from: From | undefined = undefined;
  let order: Uint8Array = NO_BYTES;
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
        from = readFrom(reader, reader.message(end, 9007199254740991));
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        order = reader.bytes(end, 1, 64);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 10) !== 10) return reader.stop("missing", end);
  if (from === undefined) return reader.stop("missing", end);

  return { objectId, from, order, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSetOrder = (writer: Writer, value: SetOrder): void => {
  writer.unknown(value.unknown, 14, "SetOrder.unknown");
  {
    writer.bytes(26, value.order, 1, 64, "SetOrder.order");
  }
  {
    const before = writer.used;
    writeFrom(writer, value.from);
    writer.message(18, before);
  }
  {
    writer.text(10, value.objectId, 1, 64, "SetOrder.objectId");
  }
};

export const readMove = (reader: Reader, end: number): Move => {
  let objectId: string = "";
  let from: From | undefined = undefined;
  let place: Place | undefined = undefined;
  let point: Point | undefined = undefined;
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
        from = readFrom(reader, reader.message(end, 9007199254740991));
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        place = readPlace(reader, reader.message(end, 9007199254740991));
        break;
      case 34:
        seen = reader.once(seen, 16, 16, start);
        point = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);
  if (place === undefined) return reader.stop("missing", end);
  if (point === undefined) return reader.stop("missing", end);

  return { objectId, from, place, point, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeMove = (writer: Writer, value: Move): void => {
  writer.unknown(value.unknown, 30, "Move.unknown");
  {
    const before = writer.used;
    writePoint(writer, value.point);
    writer.message(34, before);
  }
  {
    const before = writer.used;
    writePlace(writer, value.place);
    writer.message(26, before);
  }
  if (value.from !== undefined) {
    const before = writer.used;
    writeFrom(writer, value.from);
    writer.message(18, before);
  }
  {
    writer.text(10, value.objectId, 1, 64, "Move.objectId");
  }
};

export const readChange = (reader: Reader, end: number): Change => {
  let kind: ChangeKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 126, 2, start);
        kind = { case: "create", value: readCreate(reader, reader.message(end, 9007199254740991)) };
        break;
      case 18:
        seen = reader.once(seen, 126, 4, start);
        kind = { case: "setField", value: readSetField(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 126, 8, start);
        kind = { case: "delete", value: readDelete(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 126, 16, start);
        kind = { case: "move", value: readMove(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 126, 32, start);
        kind = { case: "setPoint", value: readSetPoint(reader, reader.message(end, 9007199254740991)) };
        break;
      case 50:
        seen = reader.once(seen, 126, 64, start);
        kind = { case: "setOrder", value: readSetOrder(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 126, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeChange = (writer: Writer, value: Change): void => {
  writer.unknown(value.unknown, 126, "Change.unknown");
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
    case "move": {
      const before = writer.used;
      writeMove(writer, value.kind.value);
      writer.message(34, before);
      break;
    }
    case "setPoint": {
      const before = writer.used;
      writeSetPoint(writer, value.kind.value);
      writer.message(42, before);
      break;
    }
    case "setOrder": {
      const before = writer.used;
      writeSetOrder(writer, value.kind.value);
      writer.message(50, before);
      break;
    }
    case "unknown":
      break;
  }
};

export const readEdit = (reader: Reader, end: number): Edit => {
  const kept = reader.hold(4076);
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
        reader.room(changes.length, 4076, start);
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

export const writeEdit = (writer: Writer, value: Edit): void => {
  const kept = writer.hold(4076, "Edit");
  writer.unknown(value.unknown, 30, "Edit.unknown");
  writer.count(value.changes.length, 4076, "Edit.changes");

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

export const readEditContent = (reader: Reader, end: number): EditContent => {
  const kept = reader.hold(4076);
  const changes: Change[] = [];
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(changes.length, 4076, start);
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

export const writeEditContent = (writer: Writer, value: EditContent): void => {
  const kept = writer.hold(4076, "EditContent");
  writer.unknown(value.unknown, 2, "EditContent.unknown");
  writer.count(value.changes.length, 4076, "EditContent.changes");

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

export const readFieldSet = (reader: Reader, end: number): FieldSet => {
  let objectId: string = "";
  let field: Field | undefined = undefined;
  let replaced: Value | undefined = undefined;
  let replacedWriter: number = 0;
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
      case 32:
        seen = reader.once(seen, 16, 16, start);
        replacedWriter = reader.unsigned(end, 0, 4294967295);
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

export const writeFieldSet = (writer: Writer, value: FieldSet): void => {
  writer.unknown(value.unknown, 30, "FieldSet.unknown");
  if (value.replacedWriter !== 0) {
    writer.unsigned(32, value.replacedWriter, 0, 4294967295, "FieldSet.replacedWriter");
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

export const readPointSet = (reader: Reader, end: number): PointSet => {
  let objectId: string = "";
  let point: Point | undefined = undefined;
  let replaced: Point | undefined = undefined;
  let replacedWriter: number = 0;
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
        point = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        replaced = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      case 32:
        seen = reader.once(seen, 16, 16, start);
        replacedWriter = reader.unsigned(end, 1, 4294967295);
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 18) !== 18) return reader.stop("missing", end);
  if (point === undefined) return reader.stop("missing", end);
  if (replaced === undefined) return reader.stop("missing", end);

  return { objectId, point, replaced, replacedWriter, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writePointSet = (writer: Writer, value: PointSet): void => {
  writer.unknown(value.unknown, 30, "PointSet.unknown");
  {
    writer.unsigned(32, value.replacedWriter, 1, 4294967295, "PointSet.replacedWriter");
  }
  {
    const before = writer.used;
    writePoint(writer, value.replaced);
    writer.message(26, before);
  }
  {
    const before = writer.used;
    writePoint(writer, value.point);
    writer.message(18, before);
  }
  {
    writer.text(10, value.objectId, 1, 64, "PointSet.objectId");
  }
};

export const readOrderSet = (reader: Reader, end: number): OrderSet => {
  let objectId: string = "";
  let order: Uint8Array = NO_BYTES;
  let replaced: Uint8Array = NO_BYTES;
  let replacedWriter: number = 0;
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
        order = reader.bytes(end, 1, 64);
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        replaced = reader.bytes(end, 1, 64);
        break;
      case 32:
        seen = reader.once(seen, 16, 16, start);
        replacedWriter = reader.unsigned(end, 1, 4294967295);
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 30) !== 30) return reader.stop("missing", end);

  return { objectId, order, replaced, replacedWriter, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeOrderSet = (writer: Writer, value: OrderSet): void => {
  writer.unknown(value.unknown, 30, "OrderSet.unknown");
  {
    writer.unsigned(32, value.replacedWriter, 1, 4294967295, "OrderSet.replacedWriter");
  }
  {
    writer.bytes(26, value.replaced, 1, 64, "OrderSet.replaced");
  }
  {
    writer.bytes(18, value.order, 1, 64, "OrderSet.order");
  }
  {
    writer.text(10, value.objectId, 1, 64, "OrderSet.objectId");
  }
};

export const readMoved = (reader: Reader, end: number): Moved => {
  let objectId: string = "";
  let place: Place | undefined = undefined;
  let point: Point | undefined = undefined;
  let replacedPlace: Place | undefined = undefined;
  let replacedPlaceWriter: number = 0;
  let replacedPoint: Point | undefined = undefined;
  let replacedPointWriter: number = 0;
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
        place = readPlace(reader, reader.message(end, 9007199254740991));
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        point = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      case 34:
        seen = reader.once(seen, 16, 16, start);
        replacedPlace = readPlace(reader, reader.message(end, 9007199254740991));
        break;
      case 40:
        seen = reader.once(seen, 32, 32, start);
        replacedPlaceWriter = reader.unsigned(end, 1, 4294967295);
        break;
      case 50:
        seen = reader.once(seen, 64, 64, start);
        replacedPoint = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      case 56:
        seen = reader.once(seen, 128, 128, start);
        replacedPointWriter = reader.unsigned(end, 1, 4294967295);
        break;
      default:
        reader.skip(key, 254, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 162) !== 162) return reader.stop("missing", end);
  if (place === undefined) return reader.stop("missing", end);
  if (point === undefined) return reader.stop("missing", end);
  if (replacedPlace === undefined) return reader.stop("missing", end);
  if (replacedPoint === undefined) return reader.stop("missing", end);

  return { objectId, place, point, replacedPlace, replacedPlaceWriter, replacedPoint, replacedPointWriter, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeMoved = (writer: Writer, value: Moved): void => {
  writer.unknown(value.unknown, 254, "Moved.unknown");
  {
    writer.unsigned(56, value.replacedPointWriter, 1, 4294967295, "Moved.replacedPointWriter");
  }
  {
    const before = writer.used;
    writePoint(writer, value.replacedPoint);
    writer.message(50, before);
  }
  {
    writer.unsigned(40, value.replacedPlaceWriter, 1, 4294967295, "Moved.replacedPlaceWriter");
  }
  {
    const before = writer.used;
    writePlace(writer, value.replacedPlace);
    writer.message(34, before);
  }
  {
    const before = writer.used;
    writePoint(writer, value.point);
    writer.message(26, before);
  }
  {
    const before = writer.used;
    writePlace(writer, value.place);
    writer.message(18, before);
  }
  {
    writer.text(10, value.objectId, 1, 64, "Moved.objectId");
  }
};

export const readAncestor = (reader: Reader, end: number): Ancestor => {
  let id: string = "";
  let point: Point | undefined = undefined;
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
        point = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);
  if (point === undefined) return reader.stop("missing", end);

  return { id, point, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeAncestor = (writer: Writer, value: Ancestor): void => {
  writer.unknown(value.unknown, 6, "Ancestor.unknown");
  {
    const before = writer.used;
    writePoint(writer, value.point);
    writer.message(18, before);
  }
  {
    writer.text(10, value.id, 1, 64, "Ancestor.id");
  }
};

export const readDeleted = (reader: Reader, end: number): Deleted => {
  let object: CanvasObject | undefined = undefined;
  const ancestors: Ancestor[] = [];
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
      case 18:
        reader.room(ancestors.length, 63, start);
        ancestors.push(readAncestor(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if (object === undefined) return reader.stop("missing", end);

  return { object, ancestors, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeDeleted = (writer: Writer, value: Deleted): void => {
  writer.unknown(value.unknown, 6, "Deleted.unknown");
  writer.count(value.ancestors.length, 63, "Deleted.ancestors");

  for (let index = value.ancestors.length - 1; index >= 0; index -= 1) {
    const item = value.ancestors[index];

    if (item !== undefined) {
      const before = writer.used;
      writeAncestor(writer, item);
      writer.message(18, before);
    }
  }
  {
    const before = writer.used;
    writeCanvasObject(writer, value.object);
    writer.message(10, before);
  }
};

export const readStoredChange = (reader: Reader, end: number): StoredChange => {
  let kind: StoredChangeKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 126, 2, start);
        kind = { case: "created", value: readCreate(reader, reader.message(end, 9007199254740991)) };
        break;
      case 18:
        seen = reader.once(seen, 126, 4, start);
        kind = { case: "fieldSet", value: readFieldSet(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 126, 8, start);
        kind = { case: "deleted", value: readDeleted(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 126, 16, start);
        kind = { case: "moved", value: readMoved(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 126, 32, start);
        kind = { case: "pointSet", value: readPointSet(reader, reader.message(end, 9007199254740991)) };
        break;
      case 50:
        seen = reader.once(seen, 126, 64, start);
        kind = { case: "orderSet", value: readOrderSet(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 126, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeStoredChange = (writer: Writer, value: StoredChange): void => {
  writer.unknown(value.unknown, 126, "StoredChange.unknown");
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
    case "moved": {
      const before = writer.used;
      writeMoved(writer, value.kind.value);
      writer.message(34, before);
      break;
    }
    case "pointSet": {
      const before = writer.used;
      writePointSet(writer, value.kind.value);
      writer.message(42, before);
      break;
    }
    case "orderSet": {
      const before = writer.used;
      writeOrderSet(writer, value.kind.value);
      writer.message(50, before);
      break;
    }
    case "unknown":
      break;
  }
};

export const readEntry = (reader: Reader, end: number): Entry => {
  const kept = reader.hold(8153);
  let format: number = 0;
  const writers: Author[] = [];
  let savedAt: number = 0;
  let kind: EntryKind = UNKNOWN_CASE;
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
        reader.room(writers.length, 4077, start);
        writers.push(readAuthor(reader, reader.message(end, 9007199254740991)));
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        savedAt = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 34:
        seen = reader.once(seen, 16, 16, start);
        kind = { case: "edit", value: readSavedEdit(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 10) !== 10) return reader.stop("missing", end);

  reader.release(kept);

  return { format, writers, savedAt, kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEntry = (writer: Writer, value: Entry): void => {
  const kept = writer.hold(8153, "Entry");
  writer.unknown(value.unknown, 30, "Entry.unknown");
  switch (value.kind.case) {
    case "edit": {
      const before = writer.used;
      writeSavedEdit(writer, value.kind.value);
      writer.message(34, before);
      break;
    }
    case "unknown":
      break;
  }
  {
    writer.unsigned(24, value.savedAt, 1, 9007199254740991, "Entry.savedAt");
  }
  writer.count(value.writers.length, 4077, "Entry.writers");

  for (let index = value.writers.length - 1; index >= 0; index -= 1) {
    const item = value.writers[index];

    if (item !== undefined) {
      const before = writer.used;
      writeAuthor(writer, item);
      writer.message(18, before);
    }
  }
  {
    writer.unsigned(8, value.format, 1, 4294967295, "Entry.format");
  }
  writer.release(kept);
};

export const readSavedEdit = (reader: Reader, end: number): SavedEdit => {
  let clientId: string = "";
  let number: number = 0;
  let digest: Uint8Array = NO_BYTES;
  const changes: StoredChange[] = [];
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
        reader.room(changes.length, 4076, start);
        changes.push(readStoredChange(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 14) !== 14) return reader.stop("missing", end);

  return { clientId, number, digest, changes, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSavedEdit = (writer: Writer, value: SavedEdit): void => {
  writer.unknown(value.unknown, 30, "SavedEdit.unknown");
  writer.count(value.changes.length, 4076, "SavedEdit.changes");

  for (let index = value.changes.length - 1; index >= 0; index -= 1) {
    const item = value.changes[index];

    if (item !== undefined) {
      const before = writer.used;
      writeStoredChange(writer, item);
      writer.message(34, before);
    }
  }
  {
    writer.bytes(26, value.digest, 32, 32, "SavedEdit.digest");
  }
  {
    writer.unsigned(16, value.number, 1, 9007199254740991, "SavedEdit.number");
  }
  {
    writer.text(10, value.clientId, 1, 64, "SavedEdit.clientId");
  }
};

export const readEntries = (reader: Reader, end: number): Entries => {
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
        entries.push(reader.bytes(end, 1, 4194304));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  reader.counted(after, entries.length, end);

  return { after, entries, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEntries = (writer: Writer, value: Entries): void => {
  writer.counted(value.after, value.entries.length, "Entries.entries");
  writer.unknown(value.unknown, 6, "Entries.unknown");
  writer.count(value.entries.length, 10000, "Entries.entries");

  for (let index = value.entries.length - 1; index >= 0; index -= 1) {
    const item = value.entries[index];

    if (item !== undefined) {
      writer.bytes(18, item, 1, 4194304, "Entries.entries");
    }
  }
  if (value.after !== 0) {
    writer.unsigned(8, value.after, 0, 9007199254740991, "Entries.after");
  }
};

export const readSaved = (reader: Reader, end: number): Saved => {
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

export const writeSaved = (writer: Writer, value: Saved): void => {
  writer.unknown(value.unknown, 2, "Saved.unknown");
  {
    writer.unsigned(8, value.position, 1, 9007199254740991, "Saved.position");
  }
};

export const readForgotten = (reader: Reader, end: number): Forgotten => {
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

export const writeForgotten = (writer: Writer, value: Forgotten): void => {
  writer.unknown(value.unknown, 0, "Forgotten.unknown");
};

export const readRefused = (reader: Reader, end: number): Refused => {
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

export const writeRefused = (writer: Writer, value: Refused): void => {
  writer.unknown(value.unknown, 2, "Refused.unknown");
  {
    writer.unsigned(8, value.reason, 1, 2147483647, "Refused.reason");
  }
};

export const readAnswer = (reader: Reader, end: number): Answer => {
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

export const writeAnswer = (writer: Writer, value: Answer): void => {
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

export const readHello = (reader: Reader, end: number): Hello => {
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

export const writeHello = (writer: Writer, value: Hello): void => {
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

export const readDragPreview = (reader: Reader, end: number): DragPreview => {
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
        reader.room(fields.length, 1014, start);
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

export const writeDragPreview = (writer: Writer, value: DragPreview): void => {
  writer.unknown(value.unknown, 6, "DragPreview.unknown");
  writer.count(value.fields.length, 1014, "DragPreview.fields");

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

export const readPing = (reader: Reader, end: number): Ping => {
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

export const writePing = (writer: Writer, value: Ping): void => {
  writer.unknown(value.unknown, 0, "Ping.unknown");
};

export const readClientMessage = (reader: Reader, end: number): ClientMessage => {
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
        seen = reader.once(seen, 60, 4, start);
        kind = { case: "hello", value: readHello(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 60, 8, start);
        kind = { case: "edit", value: readEdit(reader, reader.message(end, 1048576)) };
        break;
      case 34:
        seen = reader.once(seen, 60, 16, start);
        kind = { case: "drag", value: readDragPreview(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 60, 32, start);
        kind = { case: "ping", value: readPing(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 62, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { oldestOpenEdit, kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeClientMessage = (writer: Writer, value: ClientMessage): void => {
  writer.unknown(value.unknown, 62, "ClientMessage.unknown");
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
    case "ping": {
      const before = writer.used;
      writePing(writer, value.kind.value);
      writer.message(42, before);
      break;
    }
    case "unknown":
      break;
  }
  {
    writer.unsigned(8, value.oldestOpenEdit, 1, 9007199254740991, "ClientMessage.oldestOpenEdit");
  }
};

export const readWelcome = (reader: Reader, end: number): Welcome => {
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

export const writeWelcome = (writer: Writer, value: Welcome): void => {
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

export const readPeerDrag = (reader: Reader, end: number): PeerDrag => {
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

export const writePeerDrag = (writer: Writer, value: PeerDrag): void => {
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

export const readReconnect = (reader: Reader, end: number): Reconnect => {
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

export const writeReconnect = (writer: Writer, value: Reconnect): void => {
  writer.unknown(value.unknown, 2, "Reconnect.unknown");
  {
    writer.unsigned(8, value.reason, 1, 2147483647, "Reconnect.reason");
  }
};

export const readPong = (reader: Reader, end: number): Pong => {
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

export const writePong = (writer: Writer, value: Pong): void => {
  writer.unknown(value.unknown, 0, "Pong.unknown");
};

export const readCompressed = (reader: Reader, end: number): Compressed => {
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

export const writeCompressed = (writer: Writer, value: Compressed): void => {
  writer.unknown(value.unknown, 6, "Compressed.unknown");
  {
    writer.bytes(18, value.deflate, 1, 16777216, "Compressed.deflate");
  }
  {
    writer.unsigned(8, value.size, 1, 16777216, "Compressed.size");
  }
};

export const readServerMessage = (reader: Reader, end: number): ServerMessage => {
  let kind: ServerMessageKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 254, 2, start);
        kind = { case: "welcome", value: readWelcome(reader, reader.message(end, 9007199254740991)) };
        break;
      case 18:
        seen = reader.once(seen, 254, 4, start);
        kind = { case: "entries", value: readEntries(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 254, 8, start);
        kind = { case: "answer", value: readAnswer(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 254, 16, start);
        kind = { case: "reconnect", value: readReconnect(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 254, 32, start);
        kind = { case: "drag", value: readPeerDrag(reader, reader.message(end, 9007199254740991)) };
        break;
      case 50:
        seen = reader.once(seen, 254, 64, start);
        kind = { case: "compressed", value: readCompressed(reader, reader.message(end, 9007199254740991)) };
        break;
      case 58:
        seen = reader.once(seen, 254, 128, start);
        kind = { case: "pong", value: readPong(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 254, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeServerMessage = (writer: Writer, value: ServerMessage): void => {
  writer.unknown(value.unknown, 254, "ServerMessage.unknown");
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
    case "pong": {
      const before = writer.used;
      writePong(writer, value.kind.value);
      writer.message(58, before);
      break;
    }
    case "unknown":
      break;
  }
};

export const hasUnknownNothing = (value: Nothing): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownValue = (value: Value): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "nothing" && hasUnknownNothing(value.kind.value));

export const hasUnknownKindValue = (value: Value): boolean =>
  value.kind.case === "unknown";

export const hasUnknownAuthor = (value: Author): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  (value.agent !== undefined && hasUnknownAgent(value.agent));

export const hasUnknownAgent = (value: Agent): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownField = (value: Field): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownValue(value.value);

export const hasUnknownKindField = (value: Field): boolean =>
  hasUnknownKindValue(value.value);

export const hasUnknownStoredField = (value: StoredField): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownValue(value.value);

export const hasUnknownKindStoredField = (value: StoredField): boolean =>
  hasUnknownKindValue(value.value);

export const hasUnknownPlace = (value: Place): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownPoint = (value: Point): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownCanvasObject = (value: CanvasObject): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.fields.some(hasUnknownStoredField) ||
  hasUnknownPlace(value.place) ||
  hasUnknownPoint(value.point);

export const hasUnknownKindCanvasObject = (value: CanvasObject): boolean =>
  value.fields.some(hasUnknownKindStoredField);

export const hasUnknownCreate = (value: Create): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.fields.some(hasUnknownField) ||
  hasUnknownPlace(value.place) ||
  hasUnknownPoint(value.point);

export const hasUnknownKindCreate = (value: Create): boolean =>
  value.fields.some(hasUnknownKindField);

export const hasUnknownSetField = (value: SetField): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownField(value.field);

export const hasUnknownKindSetField = (value: SetField): boolean =>
  hasUnknownKindField(value.field);

export const hasUnknownDelete = (value: Delete): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownFrom(value.from);

export const hasUnknownFrom = (value: From): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownSetPoint = (value: SetPoint): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownFrom(value.from) ||
  hasUnknownPoint(value.point);

export const hasUnknownSetOrder = (value: SetOrder): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownFrom(value.from);

export const hasUnknownMove = (value: Move): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  (value.from !== undefined && hasUnknownFrom(value.from)) ||
  hasUnknownPlace(value.place) ||
  hasUnknownPoint(value.point);

export const hasUnknownChange = (value: Change): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "create" && hasUnknownCreate(value.kind.value)) ||
  (value.kind.case === "setField" && hasUnknownSetField(value.kind.value)) ||
  (value.kind.case === "delete" && hasUnknownDelete(value.kind.value)) ||
  (value.kind.case === "move" && hasUnknownMove(value.kind.value)) ||
  (value.kind.case === "setPoint" && hasUnknownSetPoint(value.kind.value)) ||
  (value.kind.case === "setOrder" && hasUnknownSetOrder(value.kind.value));

export const hasUnknownKindChange = (value: Change): boolean =>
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

export const hasUnknownFieldSet = (value: FieldSet): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownField(value.field) ||
  hasUnknownValue(value.replaced);

export const hasUnknownKindFieldSet = (value: FieldSet): boolean =>
  hasUnknownKindField(value.field) ||
  hasUnknownKindValue(value.replaced);

export const hasUnknownPointSet = (value: PointSet): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownPoint(value.point) ||
  hasUnknownPoint(value.replaced);

export const hasUnknownOrderSet = (value: OrderSet): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownMoved = (value: Moved): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownPlace(value.place) ||
  hasUnknownPoint(value.point) ||
  hasUnknownPlace(value.replacedPlace) ||
  hasUnknownPoint(value.replacedPoint);

export const hasUnknownAncestor = (value: Ancestor): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownPoint(value.point);

export const hasUnknownDeleted = (value: Deleted): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownCanvasObject(value.object) ||
  value.ancestors.some(hasUnknownAncestor);

export const hasUnknownKindDeleted = (value: Deleted): boolean =>
  hasUnknownKindCanvasObject(value.object);

export const hasUnknownStoredChange = (value: StoredChange): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "created" && hasUnknownCreate(value.kind.value)) ||
  (value.kind.case === "fieldSet" && hasUnknownFieldSet(value.kind.value)) ||
  (value.kind.case === "deleted" && hasUnknownDeleted(value.kind.value)) ||
  (value.kind.case === "moved" && hasUnknownMoved(value.kind.value)) ||
  (value.kind.case === "pointSet" && hasUnknownPointSet(value.kind.value)) ||
  (value.kind.case === "orderSet" && hasUnknownOrderSet(value.kind.value));

export const hasUnknownKindStoredChange = (value: StoredChange): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "created" && hasUnknownKindCreate(value.kind.value)) ||
  (value.kind.case === "fieldSet" && hasUnknownKindFieldSet(value.kind.value)) ||
  (value.kind.case === "deleted" && hasUnknownKindDeleted(value.kind.value));

/** Whether a oneof or an enum in here has a value that this schema does not have. */
export const hasUnknownKindEntry = (value: Entry): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "edit" && hasUnknownKindSavedEdit(value.kind.value));

export const hasUnknownSavedEdit = (value: SavedEdit): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.changes.some(hasUnknownStoredChange);

export const hasUnknownKindSavedEdit = (value: SavedEdit): boolean =>
  value.changes.some(hasUnknownKindStoredChange);

export const hasUnknownEntries = (value: Entries): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownSaved = (value: Saved): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownForgotten = (value: Forgotten): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownRefused = (value: Refused): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownRefusalReason(value.reason);

export const hasUnknownKindRefused = (value: Refused): boolean =>
  !isKnownRefusalReason(value.reason);

export const hasUnknownAnswer = (value: Answer): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.outcome.case === "unknown" ||
  (value.outcome.case === "saved" && hasUnknownSaved(value.outcome.value)) ||
  (value.outcome.case === "refused" && hasUnknownRefused(value.outcome.value)) ||
  (value.outcome.case === "forgotten" && hasUnknownForgotten(value.outcome.value));

export const hasUnknownKindAnswer = (value: Answer): boolean =>
  value.outcome.case === "unknown" ||
  (value.outcome.case === "refused" && hasUnknownKindRefused(value.outcome.value));

export const hasUnknownHello = (value: Hello): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownDragPreview = (value: DragPreview): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.fields.some(hasUnknownField);

export const hasUnknownKindDragPreview = (value: DragPreview): boolean =>
  value.fields.some(hasUnknownKindField);

export const hasUnknownPing = (value: Ping): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. It does not look into Edit. */
export const hasUnknownClientMessage = (value: ClientMessage): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "hello" && hasUnknownHello(value.kind.value)) ||
  (value.kind.case === "drag" && hasUnknownDragPreview(value.kind.value)) ||
  (value.kind.case === "ping" && hasUnknownPing(value.kind.value));

/** Whether a oneof or an enum in here has a value that this schema does not have. It does not look into Edit. */
export const hasUnknownKindClientMessage = (value: ClientMessage): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "drag" && hasUnknownKindDragPreview(value.kind.value));

export const hasUnknownWelcome = (value: Welcome): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownAuthor(value.you);

export const hasUnknownPeerDrag = (value: PeerDrag): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownAuthor(value.author) ||
  hasUnknownDragPreview(value.drag);

export const hasUnknownKindPeerDrag = (value: PeerDrag): boolean =>
  hasUnknownKindDragPreview(value.drag);

export const hasUnknownReconnect = (value: Reconnect): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownReconnectReason(value.reason);

export const hasUnknownKindReconnect = (value: Reconnect): boolean =>
  !isKnownReconnectReason(value.reason);

export const hasUnknownPong = (value: Pong): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownCompressed = (value: Compressed): boolean =>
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
  (value.kind.case === "compressed" && hasUnknownCompressed(value.kind.value)) ||
  (value.kind.case === "pong" && hasUnknownPong(value.kind.value));

/** Whether a oneof or an enum in here has a value that this schema does not have. */
export const hasUnknownKindServerMessage = (value: ServerMessage): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "answer" && hasUnknownKindAnswer(value.kind.value)) ||
  (value.kind.case === "reconnect" && hasUnknownKindReconnect(value.kind.value)) ||
  (value.kind.case === "drag" && hasUnknownKindPeerDrag(value.kind.value));

export const itemsInCanvasObject = (value: CanvasObject): number =>
  value.fields.length;

export const itemsInCreate = (value: Create): number =>
  value.fields.length;

export const itemsInChange = (value: Change): number =>
  (value.kind.case === "create" ? itemsInCreate(value.kind.value) : 0);

/** How many items this has against the limit in `maxItems`. */
export const itemsInEdit = (value: Edit): number =>
  total(value.changes, itemsInChange);

/** How many items this has against the limit in `maxItems`. */
export const itemsInEditContent = (value: EditContent): number =>
  total(value.changes, itemsInChange);

export const itemsInDeleted = (value: Deleted): number =>
  itemsInCanvasObject(value.object) +
  value.ancestors.length;

export const itemsInStoredChange = (value: StoredChange): number =>
  (value.kind.case === "created" ? itemsInCreate(value.kind.value) : 0) +
  (value.kind.case === "deleted" ? itemsInDeleted(value.kind.value) : 0);

/** How many items this has against the limit in `maxItems`. */
export const itemsInEntry = (value: Entry): number =>
  value.writers.length +
  (value.kind.case === "edit" ? itemsInSavedEdit(value.kind.value) : 0);

export const itemsInSavedEdit = (value: SavedEdit): number =>
  total(value.changes, itemsInStoredChange);

export const itemsInEntries = (value: Entries): number =>
  value.entries.length;

export const itemsInDragPreview = (value: DragPreview): number =>
  value.fields.length;

export const itemsInClientMessage = (value: ClientMessage): number =>
  (value.kind.case === "edit" ? itemsInEdit(value.kind.value) : 0) +
  (value.kind.case === "drag" ? itemsInDragPreview(value.kind.value) : 0);

export const itemsInPeerDrag = (value: PeerDrag): number =>
  itemsInDragPreview(value.drag);

export const itemsInServerMessage = (value: ServerMessage): number =>
  (value.kind.case === "entries" ? itemsInEntries(value.kind.value) : 0) +
  (value.kind.case === "drag" ? itemsInPeerDrag(value.kind.value) : 0);

export const encodeEdit = (value: Edit): Encoded =>
  encode(value, 1048576, "Edit", writeEdit);

export const decodeEdit = (data: Uint8Array): Decoded<Edit> =>
  decode(data, 1048576, readEdit);

export const encodeEditContent = (value: EditContent): Encoded =>
  encode(value, 1048576, "EditContent", writeEditContent);

export const decodeEditContent = (data: Uint8Array): Decoded<EditContent> =>
  decode(data, 1048576, readEditContent);

export const encodeEntry = (value: Entry): Encoded =>
  encode(value, 4194304, "Entry", writeEntry);

export const decodeEntry = (data: Uint8Array): Decoded<Entry> =>
  decode(data, 4194304, readEntry, false);

export const encodeClientMessage = (value: ClientMessage): Encoded =>
  encode(value, 1052672, "ClientMessage", writeClientMessage);

export const decodeClientMessage = (data: Uint8Array): Decoded<ClientMessage> =>
  decode(data, 1052672, readClientMessage);

export const encodeServerMessage = (value: ServerMessage): Encoded =>
  encode(value, 16777216, "ServerMessage", writeServerMessage);

export const decodeServerMessage = (data: Uint8Array): Decoded<ServerMessage> =>
  decode(data, 16777216, readServerMessage);
