// Generated from proto/v1/sanguine.proto by tools/schema. Do not edit.

import * as v1 from "@sanguine.build/proto/v1";
import { Schema } from "effect";
import {
  bytes,
  fits,
  flag,
  list,
  maybe,
  message,
  noOption,
  option,
  text,
  whole,
} from "../ts/schema.ts";

/** A field that someone set to nothing. A field that nobody wrote is not listed at all. */
export interface NothingJson {
  readonly unknown?: string;
}

export type ValueKindJson =
  | { readonly case: "nothing"; readonly value: NothingJson }
  | { readonly case: "flag"; readonly value: boolean }
  /** Lengths are whole numbers of 1/64 pixel. */
  | { readonly case: "whole"; readonly value: number }
  | { readonly case: "text"; readonly value: string }
  | { readonly case: "data"; readonly value: string }
  | { readonly case: "unknown" };

export interface ValueJson {
  /** No case means a kind that this peer does not know. It is kept and passed on. */
  readonly kind: ValueKindJson;
  readonly unknown?: string;
}

/** Who acted. The server sets it. A client only repeats what its welcome says, for its own guess. Two are the same only if every part is equal. */
export interface AuthorJson {
  /** The person, or the agent itself. */
  readonly id: string;
  /** Absent for a person who works by hand. */
  readonly agent?: AgentJson;
  readonly unknown?: string;
}

export interface AgentJson {
  /** The host never uses one twice on a canvas. The core does not check that. */
  readonly run: number;
  /** The person who is responsible for the agent. */
  readonly personId: string;
  readonly unknown?: string;
}

export interface FieldJson {
  readonly name: string;
  readonly value: ValueJson;
  readonly unknown?: string;
}

export interface StoredFieldJson {
  readonly name: string;
  readonly value: ValueJson;
  /** The place of the writer in the list of writers of the message around it. The first one is 1. */
  readonly writer: number;
  readonly unknown?: string;
}

export interface PlaceJson {
  /** Empty means the canvas itself. An object id has at least one byte. */
  readonly parentId: string;
  /** Sorts the children of one parent byte by byte, and equal keys by object id. */
  readonly order: string;
  readonly unknown?: string;
}

/** Whole numbers of 1/64 pixel, counted from the parent's own point. With this limit and max_levels of CanvasObject, the sum of all points up to the canvas is exact in JavaScript. */
export interface PointJson {
  readonly x: number;
  readonly y: number;
  readonly unknown?: string;
}

/** An object as the canvas holds it. Fields are sorted by the bytes of their names. Its size limit holds for every edit and also for every entry that is loaded. */
export interface CanvasObjectJson {
  readonly id: string;
  readonly type: string;
  readonly fields: readonly StoredFieldJson[];
  readonly place: PlaceJson;
  readonly placeWriter: number;
  readonly point: PointJson;
  readonly pointWriter: number;
  readonly unknown?: string;
}

export interface CreateJson {
  readonly objectId: string;
  readonly type: string;
  readonly fields: readonly FieldJson[];
  readonly place: PlaceJson;
  readonly point: PointJson;
  readonly unknown?: string;
}

export interface SetFieldJson {
  readonly objectId: string;
  readonly field: FieldJson;
  readonly unknown?: string;
}

export interface DeleteJson {
  readonly objectId: string;
  readonly from: FromJson;
  readonly unknown?: string;
}

/** The parent that the person saw. Empty means the canvas itself. */
export interface FromJson {
  readonly parentId: string;
  readonly unknown?: string;
}

export interface SetPointJson {
  readonly objectId: string;
  readonly from: FromJson;
  readonly point: PointJson;
  readonly unknown?: string;
}

export interface SetOrderJson {
  readonly objectId: string;
  readonly from: FromJson;
  readonly order: string;
  readonly unknown?: string;
}

/** Into another parent. Inside one parent, a client sends SetPoint or SetOrder. */
export interface MoveJson {
  readonly objectId: string;
  readonly from?: FromJson;
  readonly place: PlaceJson;
  readonly point: PointJson;
  readonly unknown?: string;
}

export type ChangeKindJson =
  | { readonly case: "create"; readonly value: CreateJson }
  | { readonly case: "setField"; readonly value: SetFieldJson }
  | { readonly case: "delete"; readonly value: DeleteJson }
  | { readonly case: "move"; readonly value: MoveJson }
  | { readonly case: "setPoint"; readonly value: SetPointJson }
  | { readonly case: "setOrder"; readonly value: SetOrderJson }
  | { readonly case: "unknown" };

export interface ChangeJson {
  readonly kind: ChangeKindJson;
  readonly unknown?: string;
}

/** Saved as a whole or refused as a whole. The core refuses it with unknown_kind if has_unknown finds anything in it.  Its items are its changes and the fields of the objects that it creates. By the size formula in model/SPEC.md, an edit with more changes or items than the limits here has an entry above max_size, and an object with more fields is above its own limit, so neither could ever be saved. The client's own codec refuses to write it. The client then tells the person that the change is too large and never adds it to the open edits. */
export interface EditJson {
  readonly clientId: string;
  /** Each client counts from 1. */
  readonly number: number;
  /** SHA-256 of the bytes that the client's encoder wrote for EditContent. The client computes it once, stores it with the edit and sends the same 32 bytes on every resend. The server never computes it again. It only compares. */
  readonly digest: string;
  readonly changes: readonly ChangeJson[];
  readonly unknown?: string;
}

/** What the client hashes for the digest of an edit. It is never sent. */
export interface EditContentJson {
  readonly changes: readonly ChangeJson[];
  readonly unknown?: string;
}

export interface FieldSetJson {
  readonly objectId: string;
  readonly field: FieldJson;
  readonly replaced: ValueJson;
  /** As in StoredField. 0 when nobody had written the field. */
  readonly replacedWriter: number;
  readonly unknown?: string;
}

export interface PointSetJson {
  readonly objectId: string;
  readonly point: PointJson;
  readonly replaced: PointJson;
  readonly replacedWriter: number;
  readonly unknown?: string;
}

export interface OrderSetJson {
  readonly objectId: string;
  readonly order: string;
  readonly replaced: string;
  readonly replacedWriter: number;
  readonly unknown?: string;
}

export interface MovedJson {
  readonly objectId: string;
  readonly place: PlaceJson;
  readonly point: PointJson;
  readonly replacedPlace: PlaceJson;
  readonly replacedPlaceWriter: number;
  readonly replacedPoint: PointJson;
  readonly replacedPointWriter: number;
  readonly unknown?: string;
}

export interface AncestorJson {
  readonly id: string;
  readonly point: PointJson;
  readonly unknown?: string;
}

export interface DeletedJson {
  readonly object: CanvasObjectJson;
  /** From the parent up to the top, as they were when the object was deleted. An undo needs them. */
  readonly ancestors: readonly AncestorJson[];
  readonly unknown?: string;
}

export type StoredChangeKindJson =
  | { readonly case: "created"; readonly value: CreateJson }
  | { readonly case: "fieldSet"; readonly value: FieldSetJson }
  | { readonly case: "deleted"; readonly value: DeletedJson }
  /** 7 is for shared text. An undo has a kind of entry of its own. */
  | { readonly case: "moved"; readonly value: MovedJson }
  | { readonly case: "pointSet"; readonly value: PointSetJson }
  | { readonly case: "orderSet"; readonly value: OrderSetJson }
  | { readonly case: "unknown" };

export interface StoredChangeJson {
  /** No case means a change that this peer does not know. It must not apply the entry. */
  readonly kind: StoredChangeKindJson;
  readonly unknown?: string;
}

export type EntryKindJson =
  | { readonly case: "edit"; readonly value: SavedEditJson }
  | { readonly case: "unknown" };

/** One line of the log. Entries carries its position. An unknown field in it has no meaning for this format, so the reader does not keep it. An unknown kind of entry, change or value is BAD_ENTRY, and has_unknown_kind finds it.  Reading an entry takes at most three times its bytes and 1.5 KiB for each item, so any entry takes less than 32 MiB. */
export interface EntryJson {
  /** Version of the meaning of an entry. Always field 1. Every change that an older reader would misunderstand raises it. This file is 3. */
  readonly format: number;
  /** Everybody whom this entry names, each once, in the order of the first use. In an edit, the first one made it. */
  readonly writers: readonly AuthorJson[];
  /** Milliseconds since 1970 in UTC. The host never gives an older time than in the entry before. The core does not check that and takes an older one. Only the position gives the order. */
  readonly savedAt: number;
  /** No case means a kind that this peer does not know. It must not apply the entry. */
  readonly kind: EntryKindJson;
  readonly unknown?: string;
}

export interface SavedEditJson {
  readonly clientId: string;
  readonly number: number;
  readonly digest: string;
  readonly changes: readonly StoredChangeJson[];
  readonly unknown?: string;
}

/** Entries in order. The first one has position after + 1, and there are no gaps. Positions are not sent, so whoever packs rows of the journal must check first that they are consecutive. */
export interface EntriesJson {
  readonly after: number;
  /** Each item is an encoded Entry, so that a host can store and send it without reading it. */
  readonly entries: readonly string[];
  readonly unknown?: string;
}

export interface SavedJson {
  readonly position: number;
  readonly unknown?: string;
}

/** The number is below the client's floor, so its first answer is gone. */
export interface ForgottenJson {
  readonly unknown?: string;
}

export interface RefusedJson {
  /** 1 numberReused, 2 noChanges, 3 canvasFull, 4 objectDeleted, 5 objectExists, 6 objectMissing, 7 fieldTwice, 8 objectTooLarge, 9 editTooLarge, 10 unavailable, 11 tooLarge, 12 trapped, 13 unknownKind, 14 moved, 15 parentDeleted, 16 parentMissing, 17 wouldLoop, 18 tooDeep, 19 hasChildren. */
  readonly reason: number;
  readonly unknown?: string;
}

export type AnswerOutcomeJson =
  | { readonly case: "saved"; readonly value: SavedJson }
  | { readonly case: "refused"; readonly value: RefusedJson }
  | { readonly case: "forgotten"; readonly value: ForgottenJson }
  | { readonly case: "unknown" };

export interface AnswerJson {
  readonly clientId: string;
  readonly editNumber: number;
  readonly outcome: AnswerOutcomeJson;
  readonly unknown?: string;
}

export interface HelloJson {
  /** The protocol that the client speaks. This file is 3. */
  readonly protocol: number;
  /** Empty on a first visit. The server then gives one out. */
  readonly clientId: string;
  /** Empty when the client has no entries yet. */
  readonly historyId: string;
  /** Last entry that the client has. */
  readonly position: number;
  readonly unknown?: string;
}

/** What a drag shows before it is an edit. It is never stored. */
export interface DragPreviewJson {
  readonly objectId: string;
  /** Empty when the drag is over. */
  readonly fields: readonly FieldJson[];
  readonly unknown?: string;
}

/** An edit had no answer for a while, perhaps because its packet was lost. TCP notices that late when nothing follows the packet, so the client sends this after it. The server answers with Pong as soon as it reads this, and does not wait for an edit that is still being stored. */
export interface PingJson {
  readonly unknown?: string;
}

export type ClientMessageKindJson =
  | { readonly case: "hello"; readonly value: HelloJson }
  | { readonly case: "edit"; readonly value: EditJson }
  | { readonly case: "drag"; readonly value: DragPreviewJson }
  | { readonly case: "ping"; readonly value: PingJson }
  | { readonly case: "unknown" };

export interface ClientMessageJson {
  /** The lowest number without an answer, or the next number when all have one. */
  readonly oldestOpenEdit: number;
  readonly kind: ClientMessageKindJson;
  readonly unknown?: string;
}

export interface WelcomeJson {
  readonly you: AuthorJson;
  readonly clientId: string;
  readonly historyId: string;
  /** Newest confirmed entry. The client is live once it has it. */
  readonly position: number;
  readonly unknown?: string;
}

export interface PeerDragJson {
  readonly author: AuthorJson;
  readonly clientId: string;
  readonly drag: DragPreviewJson;
  readonly unknown?: string;
}

export interface ReconnectJson {
  /** 1 steppedDown, 2 tooSlow. */
  readonly reason: number;
  readonly unknown?: string;
}

/** The answer to Ping. It says nothing about any edit. */
export interface PongJson {
  readonly unknown?: string;
}

/** Whoever unpacks it stops as soon as more than size bytes come out. It refuses fewer bytes, a broken stream and a message that is compressed twice. openServerMessage does all of this. Feed the stream in small parts: Chromium unpacks a whole part before anyone can stop it. Opening one holds less than 113 MiB of data: seven times the largest size, if no copy is collected before the end, and less than 1 MiB of objects. The seven are the input, its copy, the parts of that, what comes out, that joined, and the texts, which can take two bytes for each byte here. */
export interface CompressedJson {
  /** Exact size after decompression. */
  readonly size: number;
  /** Raw DEFLATE of an encoded ServerMessage that is not compressed itself. */
  readonly deflate: string;
  readonly unknown?: string;
}

export type ServerMessageKindJson =
  | { readonly case: "welcome"; readonly value: WelcomeJson }
  | { readonly case: "entries"; readonly value: EntriesJson }
  | { readonly case: "answer"; readonly value: AnswerJson }
  | { readonly case: "reconnect"; readonly value: ReconnectJson }
  | { readonly case: "drag"; readonly value: PeerDragJson }
  | { readonly case: "compressed"; readonly value: CompressedJson }
  | { readonly case: "pong"; readonly value: PongJson }
  | { readonly case: "unknown" };

export interface ServerMessageJson {
  readonly kind: ServerMessageKindJson;
  readonly unknown?: string;
}

/** A field that someone set to nothing. A field that nobody wrote is not listed at all. */
export type Nothing = v1.Nothing;

/** A field that someone set to nothing. A field that nobody wrote is not listed at all. */
export const Nothing: Schema.Codec<v1.Nothing, NothingJson> = message("Nothing", {});

export type Value = v1.Value;

export const Value: Schema.Codec<v1.Value, ValueJson> = message("Value", {
  kind: Schema.Union([
    option("nothing", Nothing),
    option("flag", flag),
    option("whole", whole(-9007199254740991, 9007199254740991)),
    option("text", text(0, 65536)),
    option("data", bytes(0, 65536)),
    noOption,
  ]),
});

export type Agent = v1.Agent;

export const Agent: Schema.Codec<v1.Agent, AgentJson> = message("Agent", {
  run: whole(1, 9007199254740991),
  personId: text(1, 64),
});

/** Who acted. The server sets it. A client only repeats what its welcome says, for its own guess. Two are the same only if every part is equal. */
export type Author = v1.Author;

/** Who acted. The server sets it. A client only repeats what its welcome says, for its own guess. Two are the same only if every part is equal. */
export const Author: Schema.Codec<v1.Author, AuthorJson> = message("Author", {
  id: text(1, 64),
  agent: maybe(Agent),
});

export type Field = v1.Field;

export const Field: Schema.Codec<v1.Field, FieldJson> = message("Field", {
  name: text(1, 64),
  value: Value,
});

export type StoredField = v1.StoredField;

export const StoredField: Schema.Codec<v1.StoredField, StoredFieldJson> = message("StoredField", {
  name: text(1, 64),
  value: Value,
  writer: whole(1, 4294967295),
});

export type Place = v1.Place;

export const Place: Schema.Codec<v1.Place, PlaceJson> = message("Place", {
  parentId: text(0, 64),
  order: bytes(1, 64),
});

/** Whole numbers of 1/64 pixel, counted from the parent's own point. With this limit and max_levels of CanvasObject, the sum of all points up to the canvas is exact in JavaScript. */
export type Point = v1.Point;

/** Whole numbers of 1/64 pixel, counted from the parent's own point. With this limit and max_levels of CanvasObject, the sum of all points up to the canvas is exact in JavaScript. */
export const Point: Schema.Codec<v1.Point, PointJson> = message("Point", {
  x: whole(-140737488355327, 140737488355327),
  y: whole(-140737488355327, 140737488355327),
});

/** An object as the canvas holds it. Fields are sorted by the bytes of their names. Its size limit holds for every edit and also for every entry that is loaded. */
export type CanvasObject = v1.CanvasObject;

/** An object as the canvas holds it. Fields are sorted by the bytes of their names. Its size limit holds for every edit and also for every entry that is loaded. */
export const CanvasObject: Schema.Codec<v1.CanvasObject, CanvasObjectJson> = message("CanvasObject", {
  id: text(1, 64),
  type: text(1, 64),
  fields: list(StoredField, 1014),
  place: Place,
  placeWriter: whole(1, 4294967295),
  point: Point,
  pointWriter: whole(1, 4294967295),
});

export type Create = v1.Create;

export const Create: Schema.Codec<v1.Create, CreateJson> = message("Create", {
  objectId: text(1, 64),
  type: text(1, 64),
  fields: list(Field, 1014),
  place: Place,
  point: Point,
});

export type SetField = v1.SetField;

export const SetField: Schema.Codec<v1.SetField, SetFieldJson> = message("SetField", {
  objectId: text(1, 64),
  field: Field,
});

/** The parent that the person saw. Empty means the canvas itself. */
export type From = v1.From;

/** The parent that the person saw. Empty means the canvas itself. */
export const From: Schema.Codec<v1.From, FromJson> = message("From", {
  parentId: text(0, 64),
});

export type Delete = v1.Delete;

export const Delete: Schema.Codec<v1.Delete, DeleteJson> = message("Delete", {
  objectId: text(1, 64),
  from: From,
});

export type SetPoint = v1.SetPoint;

export const SetPoint: Schema.Codec<v1.SetPoint, SetPointJson> = message("SetPoint", {
  objectId: text(1, 64),
  from: From,
  point: Point,
});

export type SetOrder = v1.SetOrder;

export const SetOrder: Schema.Codec<v1.SetOrder, SetOrderJson> = message("SetOrder", {
  objectId: text(1, 64),
  from: From,
  order: bytes(1, 64),
});

/** Into another parent. Inside one parent, a client sends SetPoint or SetOrder. */
export type Move = v1.Move;

/** Into another parent. Inside one parent, a client sends SetPoint or SetOrder. */
export const Move: Schema.Codec<v1.Move, MoveJson> = message("Move", {
  objectId: text(1, 64),
  from: maybe(From),
  place: Place,
  point: Point,
});

export type Change = v1.Change;

export const Change: Schema.Codec<v1.Change, ChangeJson> = message("Change", {
  kind: Schema.Union([
    option("create", Create),
    option("setField", SetField),
    option("delete", Delete),
    option("move", Move),
    option("setPoint", SetPoint),
    option("setOrder", SetOrder),
    noOption,
  ]),
});

/** Saved as a whole or refused as a whole. The core refuses it with unknown_kind if has_unknown finds anything in it.  Its items are its changes and the fields of the objects that it creates. By the size formula in model/SPEC.md, an edit with more changes or items than the limits here has an entry above max_size, and an object with more fields is above its own limit, so neither could ever be saved. The client's own codec refuses to write it. The client then tells the person that the change is too large and never adds it to the open edits. */
export type Edit = v1.Edit;

/** Saved as a whole or refused as a whole. The core refuses it with unknown_kind if has_unknown finds anything in it.  Its items are its changes and the fields of the objects that it creates. By the size formula in model/SPEC.md, an edit with more changes or items than the limits here has an entry above max_size, and an object with more fields is above its own limit, so neither could ever be saved. The client's own codec refuses to write it. The client then tells the person that the change is too large and never adds it to the open edits. */
export const Edit: Schema.Codec<v1.Edit, EditJson> = message("Edit", {
  clientId: text(1, 64),
  number: whole(1, 9007199254740991),
  digest: bytes(32, 32),
  changes: list(Change, 4076),
}).check(fits(v1.encodeEdit));

/** What the client hashes for the digest of an edit. It is never sent. */
export type EditContent = v1.EditContent;

/** What the client hashes for the digest of an edit. It is never sent. */
export const EditContent: Schema.Codec<v1.EditContent, EditContentJson> = message("EditContent", {
  changes: list(Change, 4076),
}).check(fits(v1.encodeEditContent));

export type FieldSet = v1.FieldSet;

export const FieldSet: Schema.Codec<v1.FieldSet, FieldSetJson> = message("FieldSet", {
  objectId: text(1, 64),
  field: Field,
  replaced: Value,
  replacedWriter: whole(0, 4294967295),
});

export type PointSet = v1.PointSet;

export const PointSet: Schema.Codec<v1.PointSet, PointSetJson> = message("PointSet", {
  objectId: text(1, 64),
  point: Point,
  replaced: Point,
  replacedWriter: whole(1, 4294967295),
});

export type OrderSet = v1.OrderSet;

export const OrderSet: Schema.Codec<v1.OrderSet, OrderSetJson> = message("OrderSet", {
  objectId: text(1, 64),
  order: bytes(1, 64),
  replaced: bytes(1, 64),
  replacedWriter: whole(1, 4294967295),
});

export type Moved = v1.Moved;

export const Moved: Schema.Codec<v1.Moved, MovedJson> = message("Moved", {
  objectId: text(1, 64),
  place: Place,
  point: Point,
  replacedPlace: Place,
  replacedPlaceWriter: whole(1, 4294967295),
  replacedPoint: Point,
  replacedPointWriter: whole(1, 4294967295),
});

export type Ancestor = v1.Ancestor;

export const Ancestor: Schema.Codec<v1.Ancestor, AncestorJson> = message("Ancestor", {
  id: text(1, 64),
  point: Point,
});

export type Deleted = v1.Deleted;

export const Deleted: Schema.Codec<v1.Deleted, DeletedJson> = message("Deleted", {
  object: CanvasObject,
  ancestors: list(Ancestor, 63),
});

export type StoredChange = v1.StoredChange;

export const StoredChange: Schema.Codec<v1.StoredChange, StoredChangeJson> = message("StoredChange", {
  kind: Schema.Union([
    option("created", Create),
    option("fieldSet", FieldSet),
    option("deleted", Deleted),
    option("moved", Moved),
    option("pointSet", PointSet),
    option("orderSet", OrderSet),
    noOption,
  ]),
});

export type SavedEdit = v1.SavedEdit;

export const SavedEdit: Schema.Codec<v1.SavedEdit, SavedEditJson> = message("SavedEdit", {
  clientId: text(1, 64),
  number: whole(1, 9007199254740991),
  digest: bytes(32, 32),
  changes: list(StoredChange, 4076),
});

/** One line of the log. Entries carries its position. An unknown field in it has no meaning for this format, so the reader does not keep it. An unknown kind of entry, change or value is BAD_ENTRY, and has_unknown_kind finds it.  Reading an entry takes at most three times its bytes and 1.5 KiB for each item, so any entry takes less than 32 MiB. */
export type Entry = v1.Entry;

/** One line of the log. Entries carries its position. An unknown field in it has no meaning for this format, so the reader does not keep it. An unknown kind of entry, change or value is BAD_ENTRY, and has_unknown_kind finds it.  Reading an entry takes at most three times its bytes and 1.5 KiB for each item, so any entry takes less than 32 MiB. */
export const Entry: Schema.Codec<v1.Entry, EntryJson> = message("Entry", {
  format: whole(1, 4294967295),
  writers: list(Author, 4077),
  savedAt: whole(1, 9007199254740991),
  kind: Schema.Union([
    option("edit", SavedEdit),
    noOption,
  ]),
}).check(fits(v1.encodeEntry));

/** Entries in order. The first one has position after + 1, and there are no gaps. Positions are not sent, so whoever packs rows of the journal must check first that they are consecutive. */
export type Entries = v1.Entries;

/** Entries in order. The first one has position after + 1, and there are no gaps. Positions are not sent, so whoever packs rows of the journal must check first that they are consecutive. */
export const Entries: Schema.Codec<v1.Entries, EntriesJson> = message("Entries", {
  after: whole(0, 9007199254740991),
  entries: list(bytes(1, 4194304), 10000),
});

export type Saved = v1.Saved;

export const Saved: Schema.Codec<v1.Saved, SavedJson> = message("Saved", {
  position: whole(1, 9007199254740991),
});

/** The number is below the client's floor, so its first answer is gone. */
export type Forgotten = v1.Forgotten;

/** The number is below the client's floor, so its first answer is gone. */
export const Forgotten: Schema.Codec<v1.Forgotten, ForgottenJson> = message("Forgotten", {});

export type Refused = v1.Refused;

export const Refused: Schema.Codec<v1.Refused, RefusedJson> = message("Refused", {
  reason: whole(1, 2147483647),
});

export type Answer = v1.Answer;

export const Answer: Schema.Codec<v1.Answer, AnswerJson> = message("Answer", {
  clientId: text(1, 64),
  editNumber: whole(1, 9007199254740991),
  outcome: Schema.Union([
    option("saved", Saved),
    option("refused", Refused),
    option("forgotten", Forgotten),
    noOption,
  ]),
});

export type Hello = v1.Hello;

export const Hello: Schema.Codec<v1.Hello, HelloJson> = message("Hello", {
  protocol: whole(1, 4294967295),
  clientId: text(0, 64),
  historyId: text(0, 64),
  position: whole(0, 9007199254740991),
});

/** What a drag shows before it is an edit. It is never stored. */
export type DragPreview = v1.DragPreview;

/** What a drag shows before it is an edit. It is never stored. */
export const DragPreview: Schema.Codec<v1.DragPreview, DragPreviewJson> = message("DragPreview", {
  objectId: text(1, 64),
  fields: list(Field, 1014),
});

/** An edit had no answer for a while, perhaps because its packet was lost. TCP notices that late when nothing follows the packet, so the client sends this after it. The server answers with Pong as soon as it reads this, and does not wait for an edit that is still being stored. */
export type Ping = v1.Ping;

/** An edit had no answer for a while, perhaps because its packet was lost. TCP notices that late when nothing follows the packet, so the client sends this after it. The server answers with Pong as soon as it reads this, and does not wait for an edit that is still being stored. */
export const Ping: Schema.Codec<v1.Ping, PingJson> = message("Ping", {});

export type ClientMessage = v1.ClientMessage;

export const ClientMessage: Schema.Codec<v1.ClientMessage, ClientMessageJson> = message("ClientMessage", {
  oldestOpenEdit: whole(1, 9007199254740991),
  kind: Schema.Union([
    option("hello", Hello),
    option("edit", Edit),
    option("drag", DragPreview),
    option("ping", Ping),
    noOption,
  ]),
}).check(fits(v1.encodeClientMessage));

export type Welcome = v1.Welcome;

export const Welcome: Schema.Codec<v1.Welcome, WelcomeJson> = message("Welcome", {
  you: Author,
  clientId: text(1, 64),
  historyId: text(1, 64),
  position: whole(0, 9007199254740991),
});

export type PeerDrag = v1.PeerDrag;

export const PeerDrag: Schema.Codec<v1.PeerDrag, PeerDragJson> = message("PeerDrag", {
  author: Author,
  clientId: text(1, 64),
  drag: DragPreview,
});

export type Reconnect = v1.Reconnect;

export const Reconnect: Schema.Codec<v1.Reconnect, ReconnectJson> = message("Reconnect", {
  reason: whole(1, 2147483647),
});

/** The answer to Ping. It says nothing about any edit. */
export type Pong = v1.Pong;

/** The answer to Ping. It says nothing about any edit. */
export const Pong: Schema.Codec<v1.Pong, PongJson> = message("Pong", {});

/** Whoever unpacks it stops as soon as more than size bytes come out. It refuses fewer bytes, a broken stream and a message that is compressed twice. openServerMessage does all of this. Feed the stream in small parts: Chromium unpacks a whole part before anyone can stop it. Opening one holds less than 113 MiB of data: seven times the largest size, if no copy is collected before the end, and less than 1 MiB of objects. The seven are the input, its copy, the parts of that, what comes out, that joined, and the texts, which can take two bytes for each byte here. */
export type Compressed = v1.Compressed;

/** Whoever unpacks it stops as soon as more than size bytes come out. It refuses fewer bytes, a broken stream and a message that is compressed twice. openServerMessage does all of this. Feed the stream in small parts: Chromium unpacks a whole part before anyone can stop it. Opening one holds less than 113 MiB of data: seven times the largest size, if no copy is collected before the end, and less than 1 MiB of objects. The seven are the input, its copy, the parts of that, what comes out, that joined, and the texts, which can take two bytes for each byte here. */
export const Compressed: Schema.Codec<v1.Compressed, CompressedJson> = message("Compressed", {
  size: whole(1, 16777216),
  deflate: bytes(1, 16777216),
});

export type ServerMessage = v1.ServerMessage;

export const ServerMessage: Schema.Codec<v1.ServerMessage, ServerMessageJson> = message("ServerMessage", {
  kind: Schema.Union([
    option("welcome", Welcome),
    option("entries", Entries),
    option("answer", Answer),
    option("reconnect", Reconnect),
    option("drag", PeerDrag),
    option("compressed", Compressed),
    option("pong", Pong),
    noOption,
  ]),
}).check(fits(v1.encodeServerMessage));
