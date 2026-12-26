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

import type {
  NothingJson,
  ValueJson,
  AuthorJson,
  AgentJson,
  SenderJson,
  SenderAgentJson,
  FieldJson,
  StoredFieldJson,
  PlaceJson,
  PointJson,
  CanvasObjectJson,
  CreateJson,
  SetFieldJson,
  DeleteJson,
  FromJson,
  SetPointJson,
  SetOrderJson,
  MoveJson,
  ChangeJson,
  StartRunJson,
  EndRunJson,
  UndoRunJson,
  RunRequestJson,
  EditJson,
  EditContentJson,
  FieldSetJson,
  PointSetJson,
  OrderSetJson,
  MovedJson,
  AncestorJson,
  DeletedJson,
  StoredChangeJson,
  EntryJson,
  SavedEditJson,
  RunStartedJson,
  RunEndedJson,
  FieldBackJson,
  KeptJson,
  UndoneObjectJson,
  ReturnedJson,
  UndoJson,
  AccessEndedJson,
  ClientsForgottenJson,
  EntriesJson,
  SnapshotFieldJson,
  SnapshotObjectJson,
  SavedNumberJson,
  SnapshotClientJson,
  EarlierFieldJson,
  EarlierMoveJson,
  EarlierOrderJson,
  EarlierPointJson,
  MadeJson,
  EarlierAncestorsJson,
  EarlierJson,
  SnapshotRunJson,
  LastStopJson,
  AccessEndJson,
  SnapshotPartJson,
  SavedJson,
  ForgottenJson,
  CannotTellJson,
  RefusedJson,
  UndoneJson,
  AnswerJson,
  QuestionJson,
  NotInLogJson,
  FoundJson,
  HelloJson,
  NewPassJson,
  DragPreviewJson,
  MarkJson,
  PingJson,
  HoldJson,
  ClientMessageJson,
  WelcomeJson,
  PeerDragJson,
  DragsOverJson,
  EntryPartJson,
  ReconnectJson,
  HoldGrantedJson,
  PassWantedJson,
  RightsJson,
  RefusedHeldJson,
  HeldJson,
  PongJson,
  LaterJson,
  CompressedJson,
  ServerMessageJson,
} from "@sanguine.build/proto/v1/json";

export type {
  NothingJson,
  ValueKindJson,
  ValueJson,
  AuthorJson,
  AgentJson,
  SenderJson,
  SenderAgentJson,
  FieldJson,
  StoredFieldJson,
  PlaceJson,
  PointJson,
  CanvasObjectJson,
  CreateJson,
  SetFieldJson,
  DeleteJson,
  FromJson,
  SetPointJson,
  SetOrderJson,
  MoveJson,
  ChangeKindJson,
  ChangeJson,
  StartRunJson,
  EndRunJson,
  UndoRunJson,
  RunRequestKindJson,
  RunRequestJson,
  EditJson,
  EditContentJson,
  FieldSetJson,
  PointSetJson,
  OrderSetJson,
  MovedJson,
  AncestorJson,
  DeletedJson,
  StoredChangeKindJson,
  StoredChangeJson,
  EntryKindJson,
  EntryJson,
  SavedEditJson,
  RunStartedJson,
  RunEndedJson,
  FieldBackJson,
  KeptJson,
  UndoneObjectJson,
  ReturnedJson,
  UndoJson,
  AccessEndedJson,
  ClientsForgottenJson,
  EntriesJson,
  SnapshotFieldJson,
  SnapshotObjectJson,
  SavedNumberJson,
  SnapshotClientJson,
  EarlierFieldJson,
  EarlierMoveJson,
  EarlierOrderJson,
  EarlierPointJson,
  MadeJson,
  EarlierAncestorsJson,
  EarlierKindJson,
  EarlierJson,
  SnapshotRunJson,
  LastStopJson,
  AccessEndJson,
  SnapshotPartJson,
  SavedJson,
  ForgottenJson,
  CannotTellJson,
  RefusedJson,
  UndoneJson,
  AnswerOutcomeJson,
  AnswerJson,
  QuestionJson,
  NotInLogJson,
  FoundOutcomeJson,
  FoundJson,
  HelloJson,
  NewPassJson,
  DragPreviewJson,
  MarkJson,
  PingJson,
  HoldJson,
  ClientMessageKindJson,
  ClientMessageJson,
  WelcomeJson,
  PeerDragJson,
  DragsOverJson,
  EntryPartJson,
  ReconnectJson,
  HoldGrantedJson,
  PassWantedJson,
  RightsJson,
  RefusedHeldJson,
  HeldJson,
  PongJson,
  LaterJson,
  CompressedJson,
  ServerMessageKindJson,
  ServerMessageJson,
} from "@sanguine.build/proto/v1/json";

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

/** Who acted. The core makes it from the sender and the run of an edit. Two are the same only if every part is equal. */
export type Author = v1.Author;

/** Who acted. The core makes it from the sender and the run of an edit. Two are the same only if every part is equal. */
export const Author: Schema.Codec<v1.Author, AuthorJson> = message("Author", {
  id: text(1, 64),
  agent: maybe(Agent),
});

export type SenderAgent = v1.SenderAgent;

export const SenderAgent: Schema.Codec<v1.SenderAgent, SenderAgentJson> = message("SenderAgent", {
  personId: text(1, 64),
});

/** Who is connected. The server sets it. The run of an agent is not here, because an edit names it. */
export type Sender = v1.Sender;

/** Who is connected. The server sets it. The run of an agent is not here, because an edit names it. */
export const Sender: Schema.Codec<v1.Sender, SenderJson> = message("Sender", {
  id: text(1, 64),
  agent: maybe(SenderAgent),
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

/** SetField, Delete, SetPoint, SetOrder and Move name the type that their writer means. The core refuses the edit when the object has another one. No entry has it. */
export type SetField = v1.SetField;

/** SetField, Delete, SetPoint, SetOrder and Move name the type that their writer means. The core refuses the edit when the object has another one. No entry has it. */
export const SetField: Schema.Codec<v1.SetField, SetFieldJson> = message("SetField", {
  objectId: text(1, 64),
  field: Field,
  type: text(1, 64),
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
  type: text(1, 64),
});

export type SetPoint = v1.SetPoint;

export const SetPoint: Schema.Codec<v1.SetPoint, SetPointJson> = message("SetPoint", {
  objectId: text(1, 64),
  from: From,
  point: Point,
  type: text(1, 64),
});

export type SetOrder = v1.SetOrder;

export const SetOrder: Schema.Codec<v1.SetOrder, SetOrderJson> = message("SetOrder", {
  objectId: text(1, 64),
  from: From,
  order: bytes(1, 64),
  type: text(1, 64),
});

/** Into another parent. Inside one parent, a client sends SetPoint or SetOrder. */
export type Move = v1.Move;

/** Into another parent. Inside one parent, a client sends SetPoint or SetOrder. */
export const Move: Schema.Codec<v1.Move, MoveJson> = message("Move", {
  objectId: text(1, 64),
  from: maybe(From),
  place: Place,
  point: Point,
  type: text(1, 64),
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
  seenUpTo: whole(0, 9007199254740991),
});

/** It begins a piece of work of an agent. The position of its entry is the number of the run. */
export type StartRun = v1.StartRun;

/** It begins a piece of work of an agent. The position of its entry is the number of the run. */
export const StartRun: Schema.Codec<v1.StartRun, StartRunJson> = message("StartRun", {
  name: text(1, 128),
  plannedObjects: whole(0, 4294967295),
});

export type EndRun = v1.EndRun;

export const EndRun: Schema.Codec<v1.EndRun, EndRunJson> = message("EndRun", {
  run: whole(1, 9007199254740991),
  reason: whole(1, 2147483647),
});

export type UndoRun = v1.UndoRun;

export const UndoRun: Schema.Codec<v1.UndoRun, UndoRunJson> = message("UndoRun", {
  run: whole(1, 9007199254740991),
});

export type RunRequest = v1.RunRequest;

export const RunRequest: Schema.Codec<v1.RunRequest, RunRequestJson> = message("RunRequest", {
  kind: Schema.Union([
    option("startRun", StartRun),
    option("endRun", EndRun),
    option("undoRun", UndoRun),
    noOption,
  ]),
});

/** It has changes, or one request about a run, and never both. Saved as a whole or refused as a whole. The core refuses it with unknown_kind if has_unknown finds anything in it.  Its items are its changes and the fields of the objects that it creates. By the size formula in model/SPEC.md, an edit with more changes or items than the limits here has an entry above max_size, and an object with more fields is above its own limit, so neither could ever be saved. The client's own codec refuses to write it. The client then tells the person that the change is too large and never adds it to the open edits. */
export type Edit = v1.Edit;

/** It has changes, or one request about a run, and never both. Saved as a whole or refused as a whole. The core refuses it with unknown_kind if has_unknown finds anything in it.  Its items are its changes and the fields of the objects that it creates. By the size formula in model/SPEC.md, an edit with more changes or items than the limits here has an entry above max_size, and an object with more fields is above its own limit, so neither could ever be saved. The client's own codec refuses to write it. The client then tells the person that the change is too large and never adds it to the open edits. */
export const Edit: Schema.Codec<v1.Edit, EditJson> = message("Edit", {
  clientId: text(1, 64),
  number: whole(1, 9007199254740991),
  digest: bytes(32, 32),
  changes: list(Change, 4076),
  run: whole(0, 9007199254740991),
  request: maybe(RunRequest),
  countsIn: text(0, 64),
  madeIn: text(1, 64),
  madeAt: whole(0, 281474976710655),
  random: bytes(16, 16),
}).check(fits(v1.encodeEdit));

/** What the digest of an edit covers: everything but the client id and the number, because these can change when the same edit is sent again. It is never sent. */
export type EditContent = v1.EditContent;

/** What the digest of an edit covers: everything but the client id and the number, because these can change when the same edit is sent again. It is never sent. */
export const EditContent: Schema.Codec<v1.EditContent, EditContentJson> = message("EditContent", {
  changes: list(Change, 4076),
  madeIn: text(1, 64),
  madeAt: whole(0, 281474976710655),
  random: bytes(16, 16),
  run: whole(0, 9007199254740991),
  request: maybe(RunRequest),
  countsIn: text(0, 64),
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

/** In the four kinds that an edit makes, 5 is the oldest edit about which this client may still ask, from this entry on. It is never above the number of the entry, and never below the one in an earlier entry of the same client. 6 is kept for random bytes (#39). */
export type SavedEdit = v1.SavedEdit;

/** In the four kinds that an edit makes, 5 is the oldest edit about which this client may still ask, from this entry on. It is never above the number of the entry, and never below the one in an earlier entry of the same client. 6 is kept for random bytes (#39). */
export const SavedEdit: Schema.Codec<v1.SavedEdit, SavedEditJson> = message("SavedEdit", {
  clientId: text(1, 64),
  number: whole(1, 9007199254740991),
  digest: bytes(32, 32),
  changes: list(StoredChange, 4076),
  oldestOpenEdit: whole(1, 9007199254740991),
});

/** Its position is the number of the run, also in its first writer. */
export type RunStarted = v1.RunStarted;

/** Its position is the number of the run, also in its first writer. */
export const RunStarted: Schema.Codec<v1.RunStarted, RunStartedJson> = message("RunStarted", {
  clientId: text(1, 64),
  number: whole(1, 9007199254740991),
  digest: bytes(32, 32),
  name: text(1, 128),
  oldestOpenEdit: whole(1, 9007199254740991),
  plannedObjects: whole(0, 4294967295),
});

export type RunEnded = v1.RunEnded;

export const RunEnded: Schema.Codec<v1.RunEnded, RunEndedJson> = message("RunEnded", {
  clientId: text(1, 64),
  number: whole(1, 9007199254740991),
  digest: bytes(32, 32),
  run: whole(1, 9007199254740991),
  oldestOpenEdit: whole(1, 9007199254740991),
  reason: whole(1, 2147483647),
});

/** An undo says what comes back, and not what it takes away. Entries of the run have the rest. */
export type FieldBack = v1.FieldBack;

/** An undo says what comes back, and not what it takes away. Entries of the run have the rest. */
export const FieldBack: Schema.Codec<v1.FieldBack, FieldBackJson> = message("FieldBack", {
  name: text(1, 64),
  value: maybe(Value),
  writer: whole(0, 4294967295),
});

/** A field that stays as it is. */
export type Kept = v1.Kept;

/** A field that stays as it is. */
export const Kept: Schema.Codec<v1.Kept, KeptJson> = message("Kept", {
  field: text(1, 64),
  reason: whole(1, 2147483647),
  writer: whole(0, 4294967295),
});

/** Only the fields are lists. Everything else in a line costs no item, so a run can move 10,000 objects. It is flat, because each message in it would take memory in each of 20,400 lines. */
export type UndoneObject = v1.UndoneObject;

/** Only the fields are lists. Everything else in a line costs no item, so a run can move 10,000 objects. It is flat, because each message in it would take memory in each of 20,400 lines. */
export const UndoneObject: Schema.Codec<v1.UndoneObject, UndoneObjectJson> = message("UndoneObject", {
  objectId: text(1, 64),
  back: list(FieldBack, 1014),
  keptFields: list(Kept, 1014),
  place: maybe(Place),
  placeStays: whole(0, 2147483647),
  placeWriter: whole(0, 4294967295),
  point: maybe(Point),
  pointStays: whole(0, 2147483647),
  pointWriter: whole(0, 4294967295),
  objectStays: whole(0, 2147483647),
  objectWriter: whole(0, 4294967295),
  removed: flag,
});

/** An object that the run had deleted, as it is now. */
export type Returned = v1.Returned;

/** An object that the run had deleted, as it is now. */
export const Returned: Schema.Codec<v1.Returned, ReturnedJson> = message("Returned", {
  object: CanvasObject,
  elsewhere: flag,
  clamped: flag,
});

/** It puts back what one run did and ends the run. A reader applies all lines at once, and checks the tree after the last one. */
export type Undo = v1.Undo;

/** It puts back what one run did and ends the run. A reader applies all lines at once, and checks the tree after the last one. */
export const Undo: Schema.Codec<v1.Undo, UndoJson> = message("Undo", {
  clientId: text(1, 64),
  number: whole(1, 9007199254740991),
  digest: bytes(32, 32),
  run: whole(1, 9007199254740991),
  oldestOpenEdit: whole(1, 9007199254740991),
  objects: list(UndoneObject, 20399),
  returned: list(Returned, 20399),
});

/** Every pass of this person that was signed before this entry is over, also those of their agents (S16). No edit makes it. The backend of the app asks for it. */
export type AccessEnded = v1.AccessEnded;

/** Every pass of this person that was signed before this entry is over, also those of their agents (S16). No edit makes it. The backend of the app asks for it. */
export const AccessEnded: Schema.Codec<v1.AccessEnded, AccessEndedJson> = message("AccessEnded", {
  personId: text(1, 64),
  endsRuns: flag,
  requestId: bytes(16, 16),
  by: text(0, 64),
});

/** Every client whose newest saved edit is at this position or before it counts as a new one (E10). No edit makes it. */
export type ClientsForgotten = v1.ClientsForgotten;

/** Every client whose newest saved edit is at this position or before it counts as a new one (E10). No edit makes it. */
export const ClientsForgotten: Schema.Codec<v1.ClientsForgotten, ClientsForgottenJson> = message("ClientsForgotten", {
  upTo: whole(1, 9007199254740991),
});

/** One line of the log. Entries carries its position. An unknown field in it has no meaning for this format, so the reader does not keep it. An unknown kind of entry, change or value is BAD_ENTRY, and has_unknown_kind finds it.  Reading an entry takes at most three times its bytes and 1.5 KiB for each item, so any entry takes less than 44 MiB. Only an undo comes near max_bytes and max_items. model/SPEC.md says how the server keeps each run small enough for them. */
export type Entry = v1.Entry;

/** One line of the log. Entries carries its position. An unknown field in it has no meaning for this format, so the reader does not keep it. An unknown kind of entry, change or value is BAD_ENTRY, and has_unknown_kind finds it.  Reading an entry takes at most three times its bytes and 1.5 KiB for each item, so any entry takes less than 44 MiB. Only an undo comes near max_bytes and max_items. model/SPEC.md says how the server keeps each run small enough for them. */
export const Entry: Schema.Codec<v1.Entry, EntryJson> = message("Entry", {
  format: whole(1, 4294967295),
  writers: list(Author, 13599),
  savedAt: whole(1, 9007199254740991),
  kind: Schema.Union([
    option("edit", SavedEdit),
    option("runStarted", RunStarted),
    option("runEnded", RunEnded),
    option("undo", Undo),
    option("accessEnded", AccessEnded),
    option("clientsForgotten", ClientsForgotten),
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

export type SnapshotField = v1.SnapshotField;

export const SnapshotField: Schema.Codec<v1.SnapshotField, SnapshotFieldJson> = message("SnapshotField", {
  name: text(1, 64),
  value: Value,
  writer: whole(1, 4294967295),
  position: whole(1, 9007199254740991),
});

export type SnapshotObject = v1.SnapshotObject;

export const SnapshotObject: Schema.Codec<v1.SnapshotObject, SnapshotObjectJson> = message("SnapshotObject", {
  id: text(1, 64),
  type: text(1, 64),
  fields: list(SnapshotField, 1014),
  gonePosition: whole(0, 9007199254740991),
  place: Place,
  placeWriter: whole(1, 4294967295),
  placePosition: whole(1, 9007199254740991),
  point: Point,
  pointWriter: whole(1, 4294967295),
  pointPosition: whole(1, 9007199254740991),
});

export type SavedNumber = v1.SavedNumber;

export const SavedNumber: Schema.Codec<v1.SavedNumber, SavedNumberJson> = message("SavedNumber", {
  number: whole(1, 9007199254740991),
  digest: bytes(32, 32),
  position: whole(1, 9007199254740991),
});

/** Only a client with a saved edit. A refusal is in no entry, so it is not here either. */
export type SnapshotClient = v1.SnapshotClient;

/** Only a client with a saved edit. A refusal is in no entry, so it is not here either. */
export const SnapshotClient: Schema.Codec<v1.SnapshotClient, SnapshotClientJson> = message("SnapshotClient", {
  clientId: text(1, 64),
  floor: whole(1, 9007199254740991),
  saved: list(SavedNumber, 1000000),
  lastSavedAt: whole(1, 9007199254740991),
});

export type EarlierField = v1.EarlierField;

export const EarlierField: Schema.Codec<v1.EarlierField, EarlierFieldJson> = message("EarlierField", {
  name: text(1, 64),
  value: maybe(Value),
  writer: whole(0, 4294967295),
});

/** Where the object goes when the run is still the writer of its place and of its point. */
export type EarlierMove = v1.EarlierMove;

/** Where the object goes when the run is still the writer of its place and of its point. */
export const EarlierMove: Schema.Codec<v1.EarlierMove, EarlierMoveJson> = message("EarlierMove", {
  place: Place,
  placeWriter: whole(1, 4294967295),
  point: Point,
  pointWriter: whole(1, 4294967295),
  movedAt: whole(1, 9007199254740991),
  movedChange: whole(0, 4294967295),
});

/** The key that the object had in the parent where it lies. Empty and 0 when only a move of the run has written the place, and that move can no longer go back. */
export type EarlierOrder = v1.EarlierOrder;

/** The key that the object had in the parent where it lies. Empty and 0 when only a move of the run has written the place, and that move can no longer go back. */
export const EarlierOrder: Schema.Codec<v1.EarlierOrder, EarlierOrderJson> = message("EarlierOrder", {
  order: bytes(0, 64),
  writer: whole(0, 4294967295),
});

/** The same for the point. */
export type EarlierPoint = v1.EarlierPoint;

/** The same for the point. */
export const EarlierPoint: Schema.Codec<v1.EarlierPoint, EarlierPointJson> = message("EarlierPoint", {
  point: maybe(Point),
  writer: whole(0, 4294967295),
});

/** The run made the object. */
export type Made = v1.Made;

/** The run made the object. */
export const Made: Schema.Codec<v1.Made, MadeJson> = message("Made", {});

/** What was above an object when the run deleted it, the parent first. It is not in one message with the object, because both together can be larger than a part. */
export type EarlierAncestors = v1.EarlierAncestors;

/** What was above an object when the run deleted it, the parent first. It is not in one message with the object, because both together can be larger than a part. */
export const EarlierAncestors: Schema.Codec<v1.EarlierAncestors, EarlierAncestorsJson> = message("EarlierAncestors", {
  ancestors: list(Ancestor, 63),
  deletedAt: whole(1, 9007199254740991),
  deletedChange: whole(0, 4294967295),
});

/** One thing that an undo has to know about an object. */
export type Earlier = v1.Earlier;

/** One thing that an undo has to know about an object. */
export const Earlier: Schema.Codec<v1.Earlier, EarlierJson> = message("Earlier", {
  objectId: text(1, 64),
  kind: Schema.Union([
    option("made", Made),
    option("object", CanvasObject),
    option("ancestors", EarlierAncestors),
    option("move", EarlierMove),
    option("order", EarlierOrder),
    option("point", EarlierPoint),
    option("field", EarlierField),
    noOption,
  ]),
});

/** The number of the run is in its author. */
export type SnapshotRun = v1.SnapshotRun;

/** The number of the run is in its author. */
export const SnapshotRun: Schema.Codec<v1.SnapshotRun, SnapshotRunJson> = message("SnapshotRun", {
  author: whole(1, 4294967295),
  stage: whole(1, 2147483647),
  closedAt: whole(0, 9007199254740991),
  tooOld: flag,
  earlier: list(Earlier, 1000000),
  undoSize: whole(0, 9007199254740991),
  undoItems: whole(0, 4294967295),
});

/** The newest entry that stopped this agent for this person (S13). */
export type LastStop = v1.LastStop;

/** The newest entry that stopped this agent for this person (S13). */
export const LastStop: Schema.Codec<v1.LastStop, LastStopJson> = message("LastStop", {
  agentId: text(1, 64),
  personId: text(1, 64),
  position: whole(1, 9007199254740991),
});

/** The newest AccessEnded of this person (S16). */
export type AccessEnd = v1.AccessEnd;

/** The newest AccessEnded of this person (S16). */
export const AccessEnd: Schema.Codec<v1.AccessEnd, AccessEndJson> = message("AccessEnd", {
  personId: text(1, 64),
  position: whole(1, 9007199254740991),
});

/** One part of a snapshot. It is stored as it is, and the host never reads it. The objects come first, then the deleted ids, the clients, the runs, the last Stops and the ends of access, each in the order of model/SPEC.md. An object is never cut. A client or a run that does not fit comes again as the first of its kind in the next part, with what follows.  Any object fits alone with its writers. An item takes at least 3 bytes, so max_bytes is reached before any max_count of 1000000. */
export type SnapshotPart = v1.SnapshotPart;

/** One part of a snapshot. It is stored as it is, and the host never reads it. The objects come first, then the deleted ids, the clients, the runs, the last Stops and the ends of access, each in the order of model/SPEC.md. An object is never cut. A client or a run that does not fit comes again as the first of its kind in the next part, with what follows.  Any object fits alone with its writers. An item takes at least 3 bytes, so max_bytes is reached before any max_count of 1000000. */
export const SnapshotPart: Schema.Codec<v1.SnapshotPart, SnapshotPartJson> = message("SnapshotPart", {
  format: whole(1, 4294967295),
  position: whole(0, 9007199254740991),
  number: whole(0, 4294967295),
  more: flag,
  writers: list(Author, 1000000),
  objects: list(SnapshotObject, 1000000),
  deletedIds: list(text(1, 64), 1000000),
  clients: list(SnapshotClient, 1000000),
  runs: list(SnapshotRun, 1000000),
  forgottenRun: whole(0, 9007199254740991),
  lastStops: list(LastStop, 1000000),
  accessEnds: list(AccessEnd, 1000000),
}).check(fits(v1.encodeSnapshotPart));

export type Saved = v1.Saved;

export const Saved: Schema.Codec<v1.Saved, SavedJson> = message("Saved", {
  position: whole(1, 9007199254740991),
});

/** The number is below the client's floor, so its first answer is gone. The server has looked into the log: up to this position it does not have the edit. The core does not look, and says 0. */
export type Forgotten = v1.Forgotten;

/** The number is below the client's floor, so its first answer is gone. The server has looked into the log: up to this position it does not have the edit. The core does not look, and says 0. */
export const Forgotten: Schema.Codec<v1.Forgotten, ForgottenJson> = message("Forgotten", {
  upTo: whole(0, 9007199254740991),
});

/** The edit can be in a part of the log that is deleted, or from a history that the server does not know. */
export type CannotTell = v1.CannotTell;

/** The edit can be in a part of the log that is deleted, or from a history that the server does not know. */
export const CannotTell: Schema.Codec<v1.CannotTell, CannotTellJson> = message("CannotTell", {});

export type Refused = v1.Refused;

export const Refused: Schema.Codec<v1.Refused, RefusedJson> = message("Refused", {
  reason: whole(1, 2147483647),
});

/** The run was undone before, by the entry at this position. */
export type Undone = v1.Undone;

/** The run was undone before, by the entry at this position. */
export const Undone: Schema.Codec<v1.Undone, UndoneJson> = message("Undone", {
  position: whole(1, 9007199254740991),
});

export type Answer = v1.Answer;

export const Answer: Schema.Codec<v1.Answer, AnswerJson> = message("Answer", {
  clientId: text(1, 64),
  editNumber: whole(1, 9007199254740991),
  outcome: Schema.Union([
    option("saved", Saved),
    option("refused", Refused),
    option("forgotten", Forgotten),
    option("undone", Undone),
    option("cannotTell", CannotTell),
    noOption,
  ]),
});

/** Asks if an edit was saved, and does not send it (E12). It takes a place as an edit does (W4). */
export type Question = v1.Question;

/** Asks if an edit was saved, and does not send it (E12). It takes a place as an edit does (W4). */
export const Question: Schema.Codec<v1.Question, QuestionJson> = message("Question", {
  editNumber: whole(1, 9007199254740991),
  digest: bytes(32, 32),
  madeIn: text(1, 64),
  madeAt: whole(0, 281474976710655),
  random: bytes(16, 16),
});

export type NotInLog = v1.NotInLog;

export const NotInLog: Schema.Codec<v1.NotInLog, NotInLogJson> = message("NotInLog", {
  upTo: whole(0, 9007199254740991),
});

export type Found = v1.Found;

export const Found: Schema.Codec<v1.Found, FoundJson> = message("Found", {
  editNumber: whole(1, 9007199254740991),
  random: bytes(16, 16),
  outcome: Schema.Union([
    option("saved", Saved),
    option("notInLog", NotInLog),
    option("cannotTell", CannotTell),
    option("refused", Refused),
    noOption,
  ]),
});

export type Hello = v1.Hello;

export const Hello: Schema.Codec<v1.Hello, HelloJson> = message("Hello", {
  protocol: whole(1, 4294967295),
  clientId: text(0, 64),
  historyId: text(0, 64),
  position: whole(0, 9007199254740991),
  page: bytes(0, 16),
  pass: text(0, 4096),
});

/** A pass for the same person and agent, on the connection that is open (S10). It takes the place of the old one, also when it allows less. One that is not good ends the connection with PASS_NEEDED. */
export type NewPass = v1.NewPass;

/** A pass for the same person and agent, on the connection that is open (S10). It takes the place of the old one, also when it allows less. One that is not good ends the connection with PASS_NEEDED. */
export const NewPass: Schema.Codec<v1.NewPass, NewPassJson> = message("NewPass", {
  pass: text(1, 4096),
});

/** What a drag shows before it is an edit. It is never stored. */
export type DragPreview = v1.DragPreview;

/** What a drag shows before it is an edit. It is never stored. */
export const DragPreview: Schema.Codec<v1.DragPreview, DragPreviewJson> = message("DragPreview", {
  objectId: text(1, 64),
  fields: list(Field, 1014),
  nextEdit: whole(1, 9007199254740991),
});

/** Eight random bytes that the server puts into the stream of one connection. The page sends them back when it has read everything before them. So nobody can confirm what did not come. Each connection gets bytes of its own. */
export type Mark = v1.Mark;

/** Eight random bytes that the server puts into the stream of one connection. The page sends them back when it has read everything before them. So nobody can confirm what did not come. Each connection gets bytes of its own. */
export const Mark: Schema.Codec<v1.Mark, MarkJson> = message("Mark", {
  bytes: bytes(8, 8),
});

/** An edit had no answer for a while, perhaps because its packet was lost. TCP notices that late when nothing follows the packet, so the client sends this after it. The server answers with Pong as soon as it reads this, and does not wait for an edit that is still being stored. */
export type Ping = v1.Ping;

/** An edit had no answer for a while, perhaps because its packet was lost. TCP notices that late when nothing follows the packet, so the client sends this after it. The server answers with Pong as soon as it reads this, and does not wait for an edit that is still being stored. */
export const Ping: Schema.Codec<v1.Ping, PingJson> = message("Ping", {});

/** Somebody has objects in the hand, so no agent and no undo may change them (H1 to H12). Nothing says that a hold is refused: without an answer it is not granted yet. */
export type Hold = v1.Hold;

/** Somebody has objects in the hand, so no agent and no undo may change them (H1 to H12). Nothing says that a hold is refused: without an answer it is not granted yet. */
export const Hold: Schema.Codec<v1.Hold, HoldJson> = message("Hold", {
  grab: whole(1, 9007199254740991),
  objectIds: list(text(1, 64), 100),
  over: flag,
});

export type ClientMessage = v1.ClientMessage;

export const ClientMessage: Schema.Codec<v1.ClientMessage, ClientMessageJson> = message("ClientMessage", {
  oldestOpenEdit: whole(1, 9007199254740991),
  kind: Schema.Union([
    option("hello", Hello),
    option("edit", Edit),
    option("drag", DragPreview),
    option("ping", Ping),
    option("mark", Mark),
    option("hold", Hold),
    option("question", Question),
    option("newPass", NewPass),
    noOption,
  ]),
}).check(fits(v1.encodeClientMessage));

export type Welcome = v1.Welcome;

export const Welcome: Schema.Codec<v1.Welcome, WelcomeJson> = message("Welcome", {
  you: Sender,
  clientId: text(1, 64),
  historyId: text(1, 64),
  position: whole(0, 9007199254740991),
  unreadUpTo: whole(0, 9007199254740991),
});

export type PeerDrag = v1.PeerDrag;

export const PeerDrag: Schema.Codec<v1.PeerDrag, PeerDragJson> = message("PeerDrag", {
  sender: Sender,
  clientId: text(1, 64),
  drag: DragPreview,
});

/** Every drag that this page shows is over. The ones that go on come again with their next place. */
export type DragsOver = v1.DragsOver;

/** Every drag that this page shows is over. The ones that go on come again with their next place. */
export const DragsOver: Schema.Codec<v1.DragsOver, DragsOverJson> = message("DragsOver", {});

/** A piece of one entry that is too large for one message. The pieces come in order, and no other entry comes between them. After a new connection the entry begins again. */
export type EntryPart = v1.EntryPart;

/** A piece of one entry that is too large for one message. The pieces come in order, and no other entry comes between them. After a new connection the entry begins again. */
export const EntryPart: Schema.Codec<v1.EntryPart, EntryPartJson> = message("EntryPart", {
  position: whole(1, 9007199254740991),
  offset: whole(0, 4294967295),
  size: whole(1, 4294967295),
  bytes: bytes(1, 8192),
});

export type Reconnect = v1.Reconnect;

export const Reconnect: Schema.Codec<v1.Reconnect, ReconnectJson> = message("Reconnect", {
  reason: whole(1, 2147483647),
});

export type HoldGranted = v1.HoldGranted;

export const HoldGranted: Schema.Codec<v1.HoldGranted, HoldGrantedJson> = message("HoldGranted", {
  grab: whole(1, 9007199254740991),
  lifeMs: whole(1, 4294967295),
});

/** The pass ends soon: one minute before its end, or after half of a shorter one. The page asks its app for a new one and sends it as NewPass. The server says it once for each pass. */
export type PassWanted = v1.PassWanted;

/** The pass ends soon: one minute before its end, or after half of a shorter one. The page asks its app for a new one and sends it as NewPass. The server says it once for each pass. */
export const PassWanted: Schema.Codec<v1.PassWanted, PassWantedJson> = message("PassWanted", {});

/** What the pass of this connection allows. It comes after Welcome, and after each NewPass that the server took. The page shows its buttons by it. What is not there is not allowed. */
export type Rights = v1.Rights;

/** What the pass of this connection allows. It comes after Welcome, and after each NewPass that the server took. The page shows its buttons by it. What is not there is not allowed. */
export const Rights: Schema.Codec<v1.Rights, RightsJson> = message("Rights", {
  canView: flag,
  canComment: flag,
  canSuggest: flag,
  canEdit: flag,
  canApprove: flag,
  canExport: flag,
  canAdmin: flag,
});

export type Held = v1.Held;

export const Held: Schema.Codec<v1.Held, HeldJson> = message("Held", {
  objectId: text(1, 64),
  holder: Sender,
  leftMs: whole(1, 4294967295),
});

/** Somebody holds objects of an agent's edit, so the edit is refused (H9). It is the whole refusal: the room sends either this or an Answer with REFUSAL_REASON_HELD, and never both for one edit on one connection. The Answer comes when nobody knows the holds any more, for example after a reconnect. The client does the same for both, and shows no list then. The core does not know who holds something, so this is no field of Refused. */
export type RefusedHeld = v1.RefusedHeld;

/** Somebody holds objects of an agent's edit, so the edit is refused (H9). It is the whole refusal: the room sends either this or an Answer with REFUSAL_REASON_HELD, and never both for one edit on one connection. The Answer comes when nobody knows the holds any more, for example after a reconnect. The client does the same for both, and shows no list then. The core does not know who holds something, so this is no field of Refused. */
export const RefusedHeld: Schema.Codec<v1.RefusedHeld, RefusedHeldJson> = message("RefusedHeld", {
  clientId: text(1, 64),
  editNumber: whole(1, 9007199254740991),
  held: list(Held, 8),
});

/** The answer to Ping. It says nothing about any edit. */
export type Pong = v1.Pong;

/** The answer to Ping. It says nothing about any edit. */
export const Pong: Schema.Codec<v1.Pong, PongJson> = message("Pong", {});

/** The server has the edits of this client up to this number, and they wait. It says so again while they wait. So the client neither hangs up nor sends them again. */
export type Later = v1.Later;

/** The server has the edits of this client up to this number, and they wait. It says so again while they wait. So the client neither hangs up nor sends them again. */
export const Later: Schema.Codec<v1.Later, LaterJson> = message("Later", {
  editNumber: whole(1, 9007199254740991),
  reason: whole(0, 2147483647),
});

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
    option("later", Later),
    option("part", EntryPart),
    option("dragsOver", DragsOver),
    option("mark", Mark),
    option("holdGranted", HoldGranted),
    option("refusedHeld", RefusedHeld),
    option("found", Found),
    option("passWanted", PassWanted),
    option("rights", Rights),
    noOption,
  ]),
}).check(fits(v1.encodeServerMessage));
