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
  snapshotPart: 262144,
  clientMessage: 1052672,
  serverMessage: 16777216,
} as const;

/** Most items in all lists of one message, together. The codec checks them. */
export const maxItems = {
  edit: 4076,
  editContent: 4076,
  entry: 20400,
} as const;

/** Most levels of a tree, 1 for one at the top. The core checks them. */
export const maxLevels = {
  canvasObject: 64,
} as const;

export const RunEnd = {
  unspecified: 0,
  finished: 1,
  stopped: 2,
  /** The code of the agent threw an error. Nobody stopped it. */
  failed: 3,
} as const;

/** Also holds numbers that a newer peer sends. */
export type RunEnd = number;

export const isKnownRunEnd = (value: number): value is (typeof RunEnd)[keyof typeof RunEnd] =>
  Number.isInteger(value) && value >= 0 && value < 4;

export const KeptReason = {
  unspecified: 0,
  /** Somebody else wrote it after the run. */
  changed: 1,
  /** Somebody else deleted the object. */
  deleted: 2,
  /** Somebody held the object at that moment. What was kept stays for good. */
  held: 3,
  /** The run made the object, and somebody changed it or put something in it. */
  inUse: 4,
  /** Its old place is gone or full, or moving it back would make a loop. Or somebody else has changed the other half of the move, and a move goes back whole or not at all. */
  blocked: 5,
  /** The object has no room for the earlier value. */
  objectFull: 6,
} as const;

/** Also holds numbers that a newer peer sends. */
export type KeptReason = number;

export const isKnownKeptReason = (value: number): value is (typeof KeptReason)[keyof typeof KeptReason] =>
  Number.isInteger(value) && value >= 0 && value < 7;

export const RunStage = {
  unspecified: 0,
  open: 1,
  ended: 2,
  undone: 3,
} as const;

/** Also holds numbers that a newer peer sends. */
export type RunStage = number;

export const isKnownRunStage = (value: number): value is (typeof RunStage)[keyof typeof RunStage] =>
  Number.isInteger(value) && value >= 0 && value < 4;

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
  /** Reserved. No server sends it any more, and no other reason may ever take this number. */
  unavailable: 10,
  tooLarge: 11,
  /** The core stopped on this edit. Only the host gives this reason. */
  trapped: 12,
  /** A change or value of a kind that the server does not know. */
  unknownKind: 13,
  /** No open run of this sender has the number that the edit names, or no open run at all for an end. */
  runEnded: 14,
  /** The log has no run with the number that an undo names. */
  runMissing: 15,
  /** Reserved. No server sends it any more, and no other reason may ever take this number. */
  fieldsOnly: 16,
  /** Somebody else has written a property of the edit after the agent read it. The client reads all objects of the edit again and makes a new edit with a new number. */
  changed: 17,
  /** Somebody holds an object of the edit. The client waits, reads all objects of the edit again and makes a new edit with a new number. Only an agent gets it. */
  held: 18,
  /** The log has another edit with the same made_at and random. Only the host gives this reason. */
  otherContent: 19,
  /** made_at is above the head, in the present history. Only the host gives this reason. */
  placeAboveHead: 20,
  /** The pass of the sender does not allow this. Only the core gives it, after it has looked if the edit has an answer already (S12). It is final. A pass that has ended never gives it. */
  notAllowed: 21,
  /** Somebody stopped this agent of this person, or undid a run of it that was open. A new start needs a pass whose position is at or above that entry (S13). The time of the signature does not count. */
  startNeedsNewPass: 22,
  /** The object does not lie where the edit says that the person saw it. */
  moved: 23,
  parentDeleted: 24,
  parentMissing: 25,
  wouldLoop: 26,
  tooDeep: 27,
  hasChildren: 28,
  /** The undo of the run would become too large. Nothing of the edit is stored. The agent ends this run, begins another one and makes the edit there. */
  runFull: 29,
  /** The server does not have what the undo needs any more. */
  runTooOld: 30,
  /** The object has another type than the change says. The same change can never be saved. */
  wrongType: 31,
} as const;

/** Also holds numbers that a newer peer sends. */
export type RefusalReason = number;

export const isKnownRefusalReason = (value: number): value is (typeof RefusalReason)[keyof typeof RefusalReason] =>
  Number.isInteger(value) && value >= 0 && value < 32;

export const ReconnectReason = {
  unspecified: 0,
  steppedDown: 1,
  tooSlow: 2,
  /** The page speaks an older protocol than the server. Only a newer page gets in. */
  pageTooOld: 3,
  /** The server speaks an older protocol than the page. */
  serverTooOld: 4,
  /** The room has as many connections as it can take. */
  full: 5,
  /** The pass has ended, or it is not good, or a removal came after it. A Stop is no reason: it only keeps a new run from starting. The edits stay open. The page asks its app for a new pass and connects again. The operator hears the exact reason. */
  passNeeded: 6,
} as const;

/** Also holds numbers that a newer peer sends. */
export type ReconnectReason = number;

export const isKnownReconnectReason = (value: number): value is (typeof ReconnectReason)[keyof typeof ReconnectReason] =>
  Number.isInteger(value) && value >= 0 && value < 7;

export const LaterReason = {
  /** From a server that does not know the other reasons. It means too fast. */
  unspecified: 0,
  /** Their author saves more than the canvas can send to everybody. */
  tooFast: 1,
  /** The server does not know if the canvas is still its own (O3). */
  quiet: 2,
  /** The canvas can be read, and nobody can change it (R4). */
  readOnly: 3,
  /** The storage of the server has no space left. The edit is saved when there is some. */
  storageFull: 4,
} as const;

/** Also holds numbers that a newer peer sends. */
export type LaterReason = number;

export const isKnownLaterReason = (value: number): value is (typeof LaterReason)[keyof typeof LaterReason] =>
  Number.isInteger(value) && value >= 0 && value < 5;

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

/** Who acted. The core makes it from the sender and the run of an edit. Two are the same only if every part is equal. */
export interface Author {
  /** The person, or the agent itself. */
  readonly id: string;
  /** Absent for a person who works by hand. */
  readonly agent?: Agent | undefined;
  readonly unknown?: Uint8Array | undefined;
}

export interface Agent {
  /** The position of the entry that started it. */
  readonly run: number;
  /** The person who is responsible for the agent. */
  readonly personId: string;
  readonly unknown?: Uint8Array | undefined;
}

/** Who is connected. The server sets it. The run of an agent is not here, because an edit names it. */
export interface Sender {
  readonly id: string;
  /** Absent for a person who works by hand. */
  readonly agent?: SenderAgent | undefined;
  readonly unknown?: Uint8Array | undefined;
}

export interface SenderAgent {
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

/** SetField, Delete, SetPoint, SetOrder and Move name the type that their writer means. The core refuses the edit when the object has another one. No entry has it. */
export interface SetField {
  readonly objectId: string;
  readonly field: Field;
  readonly type: string;
  readonly unknown?: Uint8Array | undefined;
}

export interface Delete {
  readonly objectId: string;
  readonly from: From;
  readonly type: string;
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
  readonly type: string;
  readonly unknown?: Uint8Array | undefined;
}

export interface SetOrder {
  readonly objectId: string;
  readonly from: From;
  readonly order: Uint8Array;
  readonly type: string;
  readonly unknown?: Uint8Array | undefined;
}

/** Into another parent. Inside one parent, a client sends SetPoint or SetOrder. */
export interface Move {
  readonly objectId: string;
  readonly from?: From | undefined;
  readonly place: Place;
  readonly point: Point;
  readonly type: string;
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
  /** Only for an agent, and not for a create: the head of the confirmed state in which the agent saw the object (E15). 0 when it has seen nothing. */
  readonly seenUpTo: number;
  readonly unknown?: Uint8Array | undefined;
}

/** It begins a piece of work of an agent. The position of its entry is the number of the run. */
export interface StartRun {
  /** People choose by it which run to undo. */
  readonly name: string;
  /** How many objects the agent plans to change. 0 when it does not know. */
  readonly plannedObjects: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface EndRun {
  readonly run: number;
  readonly reason: RunEnd;
  readonly unknown?: Uint8Array | undefined;
}

export interface UndoRun {
  readonly run: number;
  readonly unknown?: Uint8Array | undefined;
}

export type RunRequestKind =
  | { readonly case: "startRun"; readonly value: StartRun }
  | { readonly case: "endRun"; readonly value: EndRun }
  | { readonly case: "undoRun"; readonly value: UndoRun }
  | { readonly case: "unknown" };

export interface RunRequest {
  /** No case means a request that this peer does not know. The edit is refused with unknown_kind. */
  readonly kind: RunRequestKind;
  readonly unknown?: Uint8Array | undefined;
}

/** It has changes, or one request about a run, and never both. Saved as a whole or refused as a whole. The core refuses it with unknown_kind if has_unknown finds anything in it.  Its items are its changes and the fields of the objects that it creates. By the size formula in model/SPEC.md, an edit with more changes or items than the limits here has an entry above max_size, and an object with more fields is above its own limit, so neither could ever be saved. The client's own codec refuses to write it. The client then tells the person that the change is too large and never adds it to the open edits. */
export interface Edit {
  readonly clientId: string;
  /** Each client counts from 1. */
  readonly number: number;
  /** SHA-256 of the bytes that the encoder writes for EditContent. The client computes it once and stores it with the edit. The server computes it again, and closes the connection when it differs. */
  readonly digest: Uint8Array;
  readonly changes: readonly Change[];
  /** The run in which the sender acts. 0 for a person, and for a start. */
  readonly run: number;
  /** Absent in an edit with changes. */
  readonly request?: RunRequest | undefined;
  /** The history of every position in the edit: each seen_up_to, the run in which it acts, and the run that it ends or undoes (E11, E15). Empty when it has none of them. The server takes an empty one for an unknown history. */
  readonly countsIn: string;
  /** The history in which the edit was made, and the last position that the page had then, 0 on an empty canvas. The position and the random bytes together name the edit for ever (E2). */
  readonly madeIn: string;
  readonly madeAt: number;
  readonly random: Uint8Array;
  readonly unknown?: Uint8Array | undefined;
}

/** What the digest of an edit covers: everything but the client id and the number, because these can change when the same edit is sent again. It is never sent. */
export interface EditContent {
  readonly changes: readonly Change[];
  /** The history in which the edit was made, and the last position that the page had then, 0 on an empty canvas. The position and the random bytes together name the edit for ever (E2). */
  readonly madeIn: string;
  readonly madeAt: number;
  readonly random: Uint8Array;
  /** The run in which the sender acts. 0 for a person, and for a start. */
  readonly run: number;
  /** Absent in an edit with changes. */
  readonly request?: RunRequest | undefined;
  /** As in Edit. It is not the history in which the edit was made. */
  readonly countsIn: string;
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
  | { readonly case: "runStarted"; readonly value: RunStarted }
  | { readonly case: "runEnded"; readonly value: RunEnded }
  | { readonly case: "undo"; readonly value: Undo }
  | { readonly case: "accessEnded"; readonly value: AccessEnded }
  | { readonly case: "clientsForgotten"; readonly value: ClientsForgotten }
  | { readonly case: "unknown" };

/** One line of the log. Entries carries its position. An unknown field in it has no meaning for this format, so the reader does not keep it. An unknown kind of entry, change or value is BAD_ENTRY, and has_unknown_kind finds it.  Reading an entry takes at most three times its bytes and 1.5 KiB for each item, so any entry takes less than 44 MiB. Only an undo comes near max_bytes and max_items. model/SPEC.md says how the server keeps each run small enough for them. */
export interface Entry {
  /** Version of the meaning of an entry. Always field 1. Every change that an older reader would misunderstand raises it. This file is 7. */
  readonly format: number;
  /** Everybody whom this entry names, each once, in the order of the first use. The first one made it. An AccessEnded and a ClientsForgotten have none. */
  readonly writers: readonly Author[];
  /** Milliseconds since 1970 in UTC. The host never gives an older time than in the entry before. The core does not check that and takes an older one. Only the position gives the order. */
  readonly savedAt: number;
  /** No case means a kind that this peer does not know. It must not apply the entry. */
  readonly kind: EntryKind;
  readonly unknown?: Uint8Array | undefined;
}

/** In the four kinds that an edit makes, 5 is the oldest edit about which this client may still ask, from this entry on. It is never above the number of the entry, and never below the one in an earlier entry of the same client. 6 is kept for random bytes (#39). */
export interface SavedEdit {
  readonly clientId: string;
  readonly number: number;
  readonly digest: Uint8Array;
  readonly changes: readonly StoredChange[];
  readonly oldestOpenEdit: number;
  readonly unknown?: Uint8Array | undefined;
}

/** Its position is the number of the run, also in its first writer. */
export interface RunStarted {
  readonly clientId: string;
  readonly number: number;
  readonly digest: Uint8Array;
  readonly name: string;
  readonly oldestOpenEdit: number;
  readonly plannedObjects: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface RunEnded {
  readonly clientId: string;
  readonly number: number;
  readonly digest: Uint8Array;
  readonly run: number;
  readonly oldestOpenEdit: number;
  readonly reason: RunEnd;
  readonly unknown?: Uint8Array | undefined;
}

/** An undo says what comes back, and not what it takes away. Entries of the run have the rest. */
export interface FieldBack {
  readonly name: string;
  /** Absent when the field was not there before the run. Then it goes away. */
  readonly value?: Value | undefined;
  /** 0 without an earlier value. */
  readonly writer: number;
  readonly unknown?: Uint8Array | undefined;
}

/** A field that stays as it is. */
export interface Kept {
  readonly field: string;
  readonly reason: KeptReason;
  /** Who wrote what stays. 0 when the undo has no room for another writer. */
  readonly writer: number;
  readonly unknown?: Uint8Array | undefined;
}

/** Only the fields are lists. Everything else in a line costs no item, so a run can move 10,000 objects. It is flat, because each message in it would take memory in each of 20,400 lines. */
export interface UndoneObject {
  readonly objectId: string;
  readonly back: readonly FieldBack[];
  readonly keptFields: readonly Kept[];
  /** The place that comes back. Or the reason why it stays. Neither when the run did not write it. Both when it comes back only as far as an earlier move of the run, because somebody else wrote the point. */
  readonly place?: Place | undefined;
  readonly placeStays: KeptReason;
  /** Who wrote the place that the object has after this undo. 0 as in Kept, and with neither of the two. */
  readonly placeWriter: number;
  /** The same for the point. */
  readonly point?: Point | undefined;
  readonly pointStays: KeptReason;
  readonly pointWriter: number;
  /** The run made the object and it stays, or somebody else has deleted it. Then nothing else in the line says that something stays. A deleted object has no writer. */
  readonly objectStays: KeptReason;
  readonly objectWriter: number;
  /** The run had made it, and it goes. The line has nothing else. */
  readonly removed: boolean;
  readonly unknown?: Uint8Array | undefined;
}

/** An object that the run had deleted, as it is now. */
export interface Returned {
  readonly object: CanvasObject;
  /** It lies in another parent than before, because its own is gone, held or full. */
  readonly elsewhere: boolean;
  /** Its point was cut at the bound. */
  readonly clamped: boolean;
  readonly unknown?: Uint8Array | undefined;
}

/** It puts back what one run did and ends the run. A reader applies all lines at once, and checks the tree after the last one. */
export interface Undo {
  readonly clientId: string;
  readonly number: number;
  readonly digest: Uint8Array;
  readonly run: number;
  readonly oldestOpenEdit: number;
  /** Every object that the run touched, sorted by the bytes of the ids. One that comes back is here only when something of it stays. */
  readonly objects: readonly UndoneObject[];
  /** Sorted in the same way. */
  readonly returned: readonly Returned[];
  readonly unknown?: Uint8Array | undefined;
}

/** Every pass of this person that was signed before this entry is over, also those of their agents (S16). No edit makes it. The backend of the app asks for it. */
export interface AccessEnded {
  readonly personId: string;
  /** It also ends every open run that works for this person. True for a removal, and false when somebody only gets other permissions. */
  readonly endsRuns: boolean;
  /** Random bytes of the caller, so that a request that comes again is found in the log (S2). */
  readonly requestId: Uint8Array;
  /** Who did it, as the backend says. It can be empty. */
  readonly by: string;
  readonly unknown?: Uint8Array | undefined;
}

/** Every client whose newest saved edit is at this position or before it counts as a new one (E10). No edit makes it. */
export interface ClientsForgotten {
  readonly upTo: number;
  readonly unknown?: Uint8Array | undefined;
}

/** Entries in order. The first one has position after + 1, and there are no gaps. Positions are not sent, so whoever packs rows of the journal must check first that they are consecutive. */
export interface Entries {
  readonly after: number;
  /** Each item is an encoded Entry, so that a host can store and send it without reading it. */
  readonly entries: readonly Uint8Array[];
  readonly unknown?: Uint8Array | undefined;
}

export interface SnapshotField {
  readonly name: string;
  readonly value: Value;
  /** As in StoredField. */
  readonly writer: number;
  /** The entry that last wrote it. */
  readonly position: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface SnapshotObject {
  readonly id: string;
  readonly type: string;
  readonly fields: readonly SnapshotField[];
  /** The last undo that took a field of this object away, or 0. */
  readonly gonePosition: number;
  readonly place: Place;
  readonly placeWriter: number;
  /** The entry that last wrote it. */
  readonly placePosition: number;
  readonly point: Point;
  readonly pointWriter: number;
  readonly pointPosition: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface SavedNumber {
  readonly number: number;
  readonly digest: Uint8Array;
  readonly position: number;
  readonly unknown?: Uint8Array | undefined;
}

/** Only a client with a saved edit. A refusal is in no entry, so it is not here either. */
export interface SnapshotClient {
  readonly clientId: string;
  readonly floor: number;
  readonly saved: readonly SavedNumber[];
  /** The time in the entry of its newest saved edit. The same in each piece of the client. E10 forgets a client by it. */
  readonly lastSavedAt: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface EarlierField {
  readonly name: string;
  /** Absent when the field was not there before the run. */
  readonly value?: Value | undefined;
  /** As in StoredField. 0 without an earlier value. */
  readonly writer: number;
  readonly unknown?: Uint8Array | undefined;
}

/** Where the object goes when the run is still the writer of its place and of its point. */
export interface EarlierMove {
  readonly place: Place;
  /** The run itself, when only the point comes back from somebody else. The same the other way round. */
  readonly placeWriter: number;
  readonly point: Point;
  readonly pointWriter: number;
  /** The newest move of the run: its entry, and its place among the changes there, from 0 on. */
  readonly movedAt: number;
  readonly movedChange: number;
  readonly unknown?: Uint8Array | undefined;
}

/** The key that the object had in the parent where it lies. Empty and 0 when only a move of the run has written the place, and that move can no longer go back. */
export interface EarlierOrder {
  readonly order: Uint8Array;
  readonly writer: number;
  readonly unknown?: Uint8Array | undefined;
}

/** The same for the point. */
export interface EarlierPoint {
  readonly point?: Point | undefined;
  readonly writer: number;
  readonly unknown?: Uint8Array | undefined;
}

/** The run made the object. */
export interface Made {
  readonly unknown?: Uint8Array | undefined;
}

/** What was above an object when the run deleted it, the parent first. It is not in one message with the object, because both together can be larger than a part. */
export interface EarlierAncestors {
  readonly ancestors: readonly Ancestor[];
  /** The entry that deleted it, and the place of the change there, from 0 on. */
  readonly deletedAt: number;
  readonly deletedChange: number;
  readonly unknown?: Uint8Array | undefined;
}

export type EarlierKind =
  | { readonly case: "made"; readonly value: Made }
  /** The run deleted the object. This is how it was then, and ancestors comes with it. */
  | { readonly case: "object"; readonly value: CanvasObject }
  | { readonly case: "ancestors"; readonly value: EarlierAncestors }
  /** Either move, or order and point. */
  | { readonly case: "move"; readonly value: EarlierMove }
  | { readonly case: "order"; readonly value: EarlierOrder }
  | { readonly case: "point"; readonly value: EarlierPoint }
  | { readonly case: "field"; readonly value: EarlierField }
  | { readonly case: "unknown" };

/** One thing that an undo has to know about an object. */
export interface Earlier {
  readonly objectId: string;
  readonly kind: EarlierKind;
  readonly unknown?: Uint8Array | undefined;
}

/** The number of the run is in its author. */
export interface SnapshotRun {
  /** As in StoredField. */
  readonly author: number;
  readonly stage: RunStage;
  /** The entry that ended or undid it, the newest one of them. 0 for an open run. Several runs can have the same one, because an AccessEnded ends all runs of a person. */
  readonly closedAt: number;
  /** Its earlier values are gone, so it can no longer be undone. */
  readonly tooOld: boolean;
  /** Sorted by the object id, then by the number of the kind, then by the name of the field. None for a run that is undone or too old. */
  readonly earlier: readonly Earlier[];
  /** How large its undo can become, as model/SPEC.md counts it. The same in each piece of the run. */
  readonly undoSize: number;
  readonly undoItems: number;
  readonly unknown?: Uint8Array | undefined;
}

/** The newest entry that stopped this agent for this person (S13). */
export interface LastStop {
  readonly agentId: string;
  readonly personId: string;
  readonly position: number;
  readonly unknown?: Uint8Array | undefined;
}

/** The newest AccessEnded of this person (S16). */
export interface AccessEnd {
  readonly personId: string;
  readonly position: number;
  readonly unknown?: Uint8Array | undefined;
}

/** One part of a snapshot. It is stored as it is, and the host never reads it. The objects come first, then the deleted ids, the clients, the runs, the last Stops and the ends of access, each in the order of model/SPEC.md. An object is never cut. A client or a run that does not fit comes again as the first of its kind in the next part, with what follows.  Any object fits alone with its writers. An item takes at least 3 bytes, so max_bytes is reached before any max_count of 1000000. */
export interface SnapshotPart {
  /** Version of the meaning of a snapshot. Always field 1. This file is 3. It has nothing to do with the format of an entry. */
  readonly format: number;
  /** The head of the copy. The same in all parts. */
  readonly position: number;
  /** The first part is 0. */
  readonly number: number;
  /** Another part follows. */
  readonly more: boolean;
  /** Everybody whom this part names, each once, in the order of the first use. */
  readonly writers: readonly Author[];
  readonly objects: readonly SnapshotObject[];
  readonly deletedIds: readonly string[];
  readonly clients: readonly SnapshotClient[];
  readonly runs: readonly SnapshotRun[];
  /** The highest run whose record is gone, or 0. The same in all parts. */
  readonly forgottenRun: number;
  /** Without these two, an old pass could count again. */
  readonly lastStops: readonly LastStop[];
  readonly accessEnds: readonly AccessEnd[];
  readonly unknown?: Uint8Array | undefined;
}

export interface Saved {
  readonly position: number;
  readonly unknown?: Uint8Array | undefined;
}

/** The number is below the client's floor, so its first answer is gone. The server has looked into the log: up to this position it does not have the edit. The core does not look, and says 0. */
export interface Forgotten {
  readonly upTo: number;
  readonly unknown?: Uint8Array | undefined;
}

/** The edit can be in a part of the log that is deleted, or from a history that the server does not know. */
export interface CannotTell {
  readonly unknown?: Uint8Array | undefined;
}

export interface Refused {
  readonly reason: RefusalReason;
  readonly unknown?: Uint8Array | undefined;
}

/** The run was undone before, by the entry at this position. */
export interface Undone {
  readonly position: number;
  readonly unknown?: Uint8Array | undefined;
}

export type AnswerOutcome =
  | { readonly case: "saved"; readonly value: Saved }
  | { readonly case: "refused"; readonly value: Refused }
  | { readonly case: "forgotten"; readonly value: Forgotten }
  | { readonly case: "undone"; readonly value: Undone }
  | { readonly case: "cannotTell"; readonly value: CannotTell }
  | { readonly case: "unknown" };

export interface Answer {
  readonly clientId: string;
  readonly editNumber: number;
  readonly outcome: AnswerOutcome;
  readonly unknown?: Uint8Array | undefined;
}

/** Asks if an edit was saved, and does not send it (E12). It takes a place as an edit does (W4). */
export interface Question {
  /** The number that the edit has now. The answer has it again, so that a late one counts no more. */
  readonly editNumber: number;
  readonly digest: Uint8Array;
  /** As in Edit. */
  readonly madeIn: string;
  readonly madeAt: number;
  readonly random: Uint8Array;
  readonly unknown?: Uint8Array | undefined;
}

export interface NotInLog {
  readonly upTo: number;
  readonly unknown?: Uint8Array | undefined;
}

export type FoundOutcome =
  | { readonly case: "saved"; readonly value: Saved }
  | { readonly case: "notInLog"; readonly value: NotInLog }
  | { readonly case: "cannotTell"; readonly value: CannotTell }
  /** Only for OTHER_CONTENT. */
  | { readonly case: "refused"; readonly value: Refused }
  | { readonly case: "unknown" };

export interface Found {
  readonly editNumber: number;
  readonly random: Uint8Array;
  readonly outcome: FoundOutcome;
  readonly unknown?: Uint8Array | undefined;
}

export interface Hello {
  /** The protocol that the client speaks. This file is 9. */
  readonly protocol: number;
  /** Empty on a first visit. The server then gives one out. */
  readonly clientId: string;
  /** Empty when the client has no entries yet. */
  readonly historyId: string;
  /** Last entry that the client has. */
  readonly position: number;
  /** Random bytes that a page makes when it opens and never stores. By them the server tells a page that connects again from another page with the same client id (E7). It has 16 bytes. A page with protocol 4 or older sends none, and the server must still read its message to tell it that it is too old. */
  readonly page: Uint8Array;
  /** The signed pass (S10). A server takes an empty one only when its host says who is on the connection, and never because the page left it out. */
  readonly pass: string;
  readonly unknown?: Uint8Array | undefined;
}

/** A pass for the same person and agent, on the connection that is open (S10). It takes the place of the old one, also when it allows less. One that is not good ends the connection with PASS_NEEDED. */
export interface NewPass {
  readonly pass: string;
  readonly unknown?: Uint8Array | undefined;
}

/** What a drag shows before it is an edit. It is never stored. */
export interface DragPreview {
  readonly objectId: string;
  /** Empty when the drag is over. */
  readonly fields: readonly Field[];
  /** The number that the next edit of this page gets. The entry of an edit of this page with this number or a higher one ends the drag of each object that it changes. An older entry does not. */
  readonly nextEdit: number;
  readonly unknown?: Uint8Array | undefined;
}

/** Eight random bytes that the server puts into the stream of one connection. The page sends them back when it has read everything before them. So nobody can confirm what did not come. Each connection gets bytes of its own. */
export interface Mark {
  readonly bytes: Uint8Array;
  readonly unknown?: Uint8Array | undefined;
}

/** An edit had no answer for a while, perhaps because its packet was lost. TCP notices that late when nothing follows the packet, so the client sends this after it. The server answers with Pong as soon as it reads this, and does not wait for an edit that is still being stored. */
export interface Ping {
  readonly unknown?: Uint8Array | undefined;
}

/** Somebody has objects in the hand, so no agent and no undo may change them (H1 to H12). Nothing says that a hold is refused: without an answer it is not granted yet. */
export interface Hold {
  /** Each grab has a higher number than the one before it on this connection. The same number again renews the hold on the same objects. */
  readonly grab: number;
  /** The server grants all or none. Empty when the grab is over. */
  readonly objectIds: readonly string[];
  /** It releases everything that this grab holds. */
  readonly over: boolean;
  readonly unknown?: Uint8Array | undefined;
}

export type ClientMessageKind =
  | { readonly case: "hello"; readonly value: Hello }
  | { readonly case: "edit"; readonly value: Edit }
  | { readonly case: "drag"; readonly value: DragPreview }
  | { readonly case: "ping"; readonly value: Ping }
  | { readonly case: "mark"; readonly value: Mark }
  | { readonly case: "hold"; readonly value: Hold }
  | { readonly case: "question"; readonly value: Question }
  | { readonly case: "newPass"; readonly value: NewPass }
  | { readonly case: "unknown" };

export interface ClientMessage {
  /** The lowest number without an answer, or the next number when all have one. */
  readonly oldestOpenEdit: number;
  readonly kind: ClientMessageKind;
  readonly unknown?: Uint8Array | undefined;
}

export interface Welcome {
  readonly you: Sender;
  readonly clientId: string;
  readonly historyId: string;
  /** Newest confirmed entry. The client is live once it has it. */
  readonly position: number;
  /** The newest saved entry while the canvas can only be read (R4), and 0 otherwise. The server cannot read all of them, so a client below it shows an older state. */
  readonly unreadUpTo: number;
  readonly unknown?: Uint8Array | undefined;
}

export interface PeerDrag {
  readonly sender: Sender;
  readonly clientId: string;
  readonly drag: DragPreview;
  readonly unknown?: Uint8Array | undefined;
}

/** Every drag that this page shows is over. The ones that go on come again with their next place. */
export interface DragsOver {
  readonly unknown?: Uint8Array | undefined;
}

/** A piece of one entry that is too large for one message. The pieces come in order, and no other entry comes between them. After a new connection the entry begins again. */
export interface EntryPart {
  readonly position: number;
  /** Where this piece begins in the entry. */
  readonly offset: number;
  /** The size of the whole entry. */
  readonly size: number;
  readonly bytes: Uint8Array;
  readonly unknown?: Uint8Array | undefined;
}

export interface Reconnect {
  readonly reason: ReconnectReason;
  readonly unknown?: Uint8Array | undefined;
}

export interface HoldGranted {
  readonly grab: number;
  /** Counted from when the client asked, and not from when this arrives. */
  readonly lifeMs: number;
  readonly unknown?: Uint8Array | undefined;
}

/** The pass ends soon: one minute before its end, or after half of a shorter one. The page asks its app for a new one and sends it as NewPass. The server says it once for each pass. */
export interface PassWanted {
  readonly unknown?: Uint8Array | undefined;
}

/** What the pass of this connection allows. It comes after Welcome, and after each NewPass that the server took. The page shows its buttons by it. What is not there is not allowed. */
export interface Rights {
  readonly canView: boolean;
  readonly canComment: boolean;
  readonly canSuggest: boolean;
  readonly canEdit: boolean;
  readonly canApprove: boolean;
  readonly canExport: boolean;
  readonly canAdmin: boolean;
  readonly unknown?: Uint8Array | undefined;
}

/** Somebody holds objects of an agent's edit, so the edit is refused (H9). It is the whole refusal: the room sends either this or an Answer with REFUSAL_REASON_HELD, and never both for one edit on one connection. The Answer comes when nobody knows the holds any more, for example after a reconnect. The client does the same for both, and shows no list then. The core does not know who holds something, so this is no field of Refused. */
export interface RefusedHeld {
  readonly clientId: string;
  readonly editNumber: number;
  /** The first 8 of them. */
  readonly held: readonly Held[];
  readonly unknown?: Uint8Array | undefined;
}

export interface Held {
  readonly objectId: string;
  readonly holder: Sender;
  /** The hold ends after this time, unless its page renews it before. */
  readonly leftMs: number;
  readonly unknown?: Uint8Array | undefined;
}

/** The answer to Ping. It says nothing about any edit. */
export interface Pong {
  readonly unknown?: Uint8Array | undefined;
}

/** The server has the edits of this client up to this number, and they wait. It says so again while they wait. So the client neither hangs up nor sends them again. */
export interface Later {
  readonly editNumber: number;
  readonly reason: LaterReason;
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
  | { readonly case: "later"; readonly value: Later }
  | { readonly case: "part"; readonly value: EntryPart }
  | { readonly case: "dragsOver"; readonly value: DragsOver }
  | { readonly case: "mark"; readonly value: Mark }
  | { readonly case: "holdGranted"; readonly value: HoldGranted }
  | { readonly case: "refusedHeld"; readonly value: RefusedHeld }
  | { readonly case: "found"; readonly value: Found }
  | { readonly case: "passWanted"; readonly value: PassWanted }
  | { readonly case: "rights"; readonly value: Rights }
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

export const readSender = (reader: Reader, end: number): Sender => {
  let id: string = "";
  let agent: SenderAgent | undefined = undefined;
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
        agent = readSenderAgent(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { id, agent, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSender = (writer: Writer, value: Sender): void => {
  writer.unknown(value.unknown, 6, "Sender.unknown");
  if (value.agent !== undefined) {
    const before = writer.used;
    writeSenderAgent(writer, value.agent);
    writer.message(18, before);
  }
  {
    writer.text(10, value.id, 1, 64, "Sender.id");
  }
};

export const readSenderAgent = (reader: Reader, end: number): SenderAgent => {
  let personId: string = "";
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        personId = reader.text(end, 1, 64);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { personId, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSenderAgent = (writer: Writer, value: SenderAgent): void => {
  writer.unknown(value.unknown, 2, "SenderAgent.unknown");
  {
    writer.text(10, value.personId, 1, 64, "SenderAgent.personId");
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
  let type: string = "";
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
        type = reader.text(end, 1, 64);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 10) !== 10) return reader.stop("missing", end);
  if (field === undefined) return reader.stop("missing", end);

  return { objectId, field, type, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSetField = (writer: Writer, value: SetField): void => {
  writer.unknown(value.unknown, 14, "SetField.unknown");
  {
    writer.text(26, value.type, 1, 64, "SetField.type");
  }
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
  let type: string = "";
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
        type = reader.text(end, 1, 64);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 10) !== 10) return reader.stop("missing", end);
  if (from === undefined) return reader.stop("missing", end);

  return { objectId, from, type, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeDelete = (writer: Writer, value: Delete): void => {
  writer.unknown(value.unknown, 14, "Delete.unknown");
  {
    writer.text(26, value.type, 1, 64, "Delete.type");
  }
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
  let type: string = "";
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
      case 34:
        seen = reader.once(seen, 16, 16, start);
        type = reader.text(end, 1, 64);
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 18) !== 18) return reader.stop("missing", end);
  if (from === undefined) return reader.stop("missing", end);
  if (point === undefined) return reader.stop("missing", end);

  return { objectId, from, point, type, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSetPoint = (writer: Writer, value: SetPoint): void => {
  writer.unknown(value.unknown, 30, "SetPoint.unknown");
  {
    writer.text(34, value.type, 1, 64, "SetPoint.type");
  }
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
  let type: string = "";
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
      case 34:
        seen = reader.once(seen, 16, 16, start);
        type = reader.text(end, 1, 64);
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 26) !== 26) return reader.stop("missing", end);
  if (from === undefined) return reader.stop("missing", end);

  return { objectId, from, order, type, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSetOrder = (writer: Writer, value: SetOrder): void => {
  writer.unknown(value.unknown, 30, "SetOrder.unknown");
  {
    writer.text(34, value.type, 1, 64, "SetOrder.type");
  }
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
  let type: string = "";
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
      case 42:
        seen = reader.once(seen, 32, 32, start);
        type = reader.text(end, 1, 64);
        break;
      default:
        reader.skip(key, 62, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 34) !== 34) return reader.stop("missing", end);
  if (place === undefined) return reader.stop("missing", end);
  if (point === undefined) return reader.stop("missing", end);

  return { objectId, from, place, point, type, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeMove = (writer: Writer, value: Move): void => {
  writer.unknown(value.unknown, 62, "Move.unknown");
  {
    writer.text(42, value.type, 1, 64, "Move.type");
  }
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
  let seenUpTo: number = 0;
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
      case 120:
        seen = reader.once(seen, 32768, 32768, start);
        seenUpTo = reader.unsigned(end, 0, 9007199254740991);
        break;
      default:
        reader.skip(key, 32894, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { kind, seenUpTo, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeChange = (writer: Writer, value: Change): void => {
  writer.unknown(value.unknown, 32894, "Change.unknown");
  if (value.seenUpTo !== 0) {
    writer.unsigned(120, value.seenUpTo, 0, 9007199254740991, "Change.seenUpTo");
  }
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

export const readStartRun = (reader: Reader, end: number): StartRun => {
  let name: string = "";
  let plannedObjects: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        name = reader.text(end, 1, 128);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        plannedObjects = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { name, plannedObjects, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeStartRun = (writer: Writer, value: StartRun): void => {
  writer.unknown(value.unknown, 6, "StartRun.unknown");
  if (value.plannedObjects !== 0) {
    writer.unsigned(16, value.plannedObjects, 0, 4294967295, "StartRun.plannedObjects");
  }
  {
    writer.text(10, value.name, 1, 128, "StartRun.name");
  }
};

export const readEndRun = (reader: Reader, end: number): EndRun => {
  let run: number = 0;
  let reason: RunEnd = 0;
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

  return { run, reason, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEndRun = (writer: Writer, value: EndRun): void => {
  writer.unknown(value.unknown, 6, "EndRun.unknown");
  {
    writer.unsigned(16, value.reason, 1, 2147483647, "EndRun.reason");
  }
  {
    writer.unsigned(8, value.run, 1, 9007199254740991, "EndRun.run");
  }
};

export const readUndoRun = (reader: Reader, end: number): UndoRun => {
  let run: number = 0;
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
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { run, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeUndoRun = (writer: Writer, value: UndoRun): void => {
  writer.unknown(value.unknown, 2, "UndoRun.unknown");
  {
    writer.unsigned(8, value.run, 1, 9007199254740991, "UndoRun.run");
  }
};

export const readRunRequest = (reader: Reader, end: number): RunRequest => {
  let kind: RunRequestKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 14, 2, start);
        kind = { case: "startRun", value: readStartRun(reader, reader.message(end, 9007199254740991)) };
        break;
      case 18:
        seen = reader.once(seen, 14, 4, start);
        kind = { case: "endRun", value: readEndRun(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 14, 8, start);
        kind = { case: "undoRun", value: readUndoRun(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeRunRequest = (writer: Writer, value: RunRequest): void => {
  writer.unknown(value.unknown, 14, "RunRequest.unknown");
  switch (value.kind.case) {
    case "startRun": {
      const before = writer.used;
      writeStartRun(writer, value.kind.value);
      writer.message(10, before);
      break;
    }
    case "endRun": {
      const before = writer.used;
      writeEndRun(writer, value.kind.value);
      writer.message(18, before);
      break;
    }
    case "undoRun": {
      const before = writer.used;
      writeUndoRun(writer, value.kind.value);
      writer.message(26, before);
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
  let run: number = 0;
  let request: RunRequest | undefined = undefined;
  let countsIn: string = "";
  let madeIn: string = "";
  let madeAt: number = 0;
  let random: Uint8Array = NO_BYTES;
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
      case 40:
        seen = reader.once(seen, 32, 32, start);
        run = reader.unsigned(end, 0, 9007199254740991);
        break;
      case 50:
        seen = reader.once(seen, 64, 64, start);
        request = readRunRequest(reader, reader.message(end, 9007199254740991));
        break;
      case 58:
        seen = reader.once(seen, 128, 128, start);
        countsIn = reader.text(end, 0, 64);
        break;
      case 66:
        seen = reader.once(seen, 256, 256, start);
        madeIn = reader.text(end, 1, 64);
        break;
      case 72:
        seen = reader.once(seen, 512, 512, start);
        madeAt = reader.unsigned(end, 0, 281474976710655);
        break;
      case 82:
        seen = reader.once(seen, 1024, 1024, start);
        random = reader.bytes(end, 16, 16);
        break;
      default:
        reader.skip(key, 2046, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 1294) !== 1294) return reader.stop("missing", end);

  reader.release(kept);

  return { clientId, number, digest, changes, run, request, countsIn, madeIn, madeAt, random, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEdit = (writer: Writer, value: Edit): void => {
  const kept = writer.hold(4076, "Edit");
  writer.unknown(value.unknown, 2046, "Edit.unknown");
  {
    writer.bytes(82, value.random, 16, 16, "Edit.random");
  }
  if (value.madeAt !== 0) {
    writer.unsigned(72, value.madeAt, 0, 281474976710655, "Edit.madeAt");
  }
  {
    writer.text(66, value.madeIn, 1, 64, "Edit.madeIn");
  }
  if (value.countsIn.length > 0) {
    writer.text(58, value.countsIn, 0, 64, "Edit.countsIn");
  }
  if (value.request !== undefined) {
    const before = writer.used;
    writeRunRequest(writer, value.request);
    writer.message(50, before);
  }
  if (value.run !== 0) {
    writer.unsigned(40, value.run, 0, 9007199254740991, "Edit.run");
  }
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
  let madeIn: string = "";
  let madeAt: number = 0;
  let random: Uint8Array = NO_BYTES;
  let run: number = 0;
  let request: RunRequest | undefined = undefined;
  let countsIn: string = "";
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(changes.length, 4076, start);
        changes.push(readChange(reader, reader.message(end, 9007199254740991)));
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        madeIn = reader.text(end, 1, 64);
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        madeAt = reader.unsigned(end, 0, 281474976710655);
        break;
      case 34:
        seen = reader.once(seen, 16, 16, start);
        random = reader.bytes(end, 16, 16);
        break;
      case 40:
        seen = reader.once(seen, 32, 32, start);
        run = reader.unsigned(end, 0, 9007199254740991);
        break;
      case 50:
        seen = reader.once(seen, 64, 64, start);
        request = readRunRequest(reader, reader.message(end, 9007199254740991));
        break;
      case 58:
        seen = reader.once(seen, 128, 128, start);
        countsIn = reader.text(end, 0, 64);
        break;
      default:
        reader.skip(key, 254, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 20) !== 20) return reader.stop("missing", end);

  reader.release(kept);

  return { changes, madeIn, madeAt, random, run, request, countsIn, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEditContent = (writer: Writer, value: EditContent): void => {
  const kept = writer.hold(4076, "EditContent");
  writer.unknown(value.unknown, 254, "EditContent.unknown");
  if (value.countsIn.length > 0) {
    writer.text(58, value.countsIn, 0, 64, "EditContent.countsIn");
  }
  if (value.request !== undefined) {
    const before = writer.used;
    writeRunRequest(writer, value.request);
    writer.message(50, before);
  }
  if (value.run !== 0) {
    writer.unsigned(40, value.run, 0, 9007199254740991, "EditContent.run");
  }
  {
    writer.bytes(34, value.random, 16, 16, "EditContent.random");
  }
  if (value.madeAt !== 0) {
    writer.unsigned(24, value.madeAt, 0, 281474976710655, "EditContent.madeAt");
  }
  {
    writer.text(18, value.madeIn, 1, 64, "EditContent.madeIn");
  }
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
  const kept = reader.hold(20400);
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
        reader.room(writers.length, 13599, start);
        writers.push(readAuthor(reader, reader.message(end, 9007199254740991)));
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        savedAt = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 34:
        seen = reader.once(seen, 1008, 16, start);
        kind = { case: "edit", value: readSavedEdit(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 1008, 32, start);
        kind = { case: "runStarted", value: readRunStarted(reader, reader.message(end, 9007199254740991)) };
        break;
      case 50:
        seen = reader.once(seen, 1008, 64, start);
        kind = { case: "runEnded", value: readRunEnded(reader, reader.message(end, 9007199254740991)) };
        break;
      case 58:
        seen = reader.once(seen, 1008, 128, start);
        kind = { case: "undo", value: readUndo(reader, reader.message(end, 9007199254740991)) };
        break;
      case 66:
        seen = reader.once(seen, 1008, 256, start);
        kind = { case: "accessEnded", value: readAccessEnded(reader, reader.message(end, 9007199254740991)) };
        break;
      case 74:
        seen = reader.once(seen, 1008, 512, start);
        kind = { case: "clientsForgotten", value: readClientsForgotten(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 1022, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 10) !== 10) return reader.stop("missing", end);

  reader.release(kept);

  return { format, writers, savedAt, kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEntry = (writer: Writer, value: Entry): void => {
  const kept = writer.hold(20400, "Entry");
  writer.unknown(value.unknown, 1022, "Entry.unknown");
  switch (value.kind.case) {
    case "edit": {
      const before = writer.used;
      writeSavedEdit(writer, value.kind.value);
      writer.message(34, before);
      break;
    }
    case "runStarted": {
      const before = writer.used;
      writeRunStarted(writer, value.kind.value);
      writer.message(42, before);
      break;
    }
    case "runEnded": {
      const before = writer.used;
      writeRunEnded(writer, value.kind.value);
      writer.message(50, before);
      break;
    }
    case "undo": {
      const before = writer.used;
      writeUndo(writer, value.kind.value);
      writer.message(58, before);
      break;
    }
    case "accessEnded": {
      const before = writer.used;
      writeAccessEnded(writer, value.kind.value);
      writer.message(66, before);
      break;
    }
    case "clientsForgotten": {
      const before = writer.used;
      writeClientsForgotten(writer, value.kind.value);
      writer.message(74, before);
      break;
    }
    case "unknown":
      break;
  }
  {
    writer.unsigned(24, value.savedAt, 1, 9007199254740991, "Entry.savedAt");
  }
  writer.count(value.writers.length, 13599, "Entry.writers");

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
  let oldestOpenEdit: number = 0;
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
      case 40:
        seen = reader.once(seen, 32, 32, start);
        oldestOpenEdit = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 62, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 46) !== 46) return reader.stop("missing", end);

  return { clientId, number, digest, changes, oldestOpenEdit, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSavedEdit = (writer: Writer, value: SavedEdit): void => {
  writer.unknown(value.unknown, 62, "SavedEdit.unknown");
  {
    writer.unsigned(40, value.oldestOpenEdit, 1, 9007199254740991, "SavedEdit.oldestOpenEdit");
  }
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

export const readRunStarted = (reader: Reader, end: number): RunStarted => {
  let clientId: string = "";
  let number: number = 0;
  let digest: Uint8Array = NO_BYTES;
  let name: string = "";
  let oldestOpenEdit: number = 0;
  let plannedObjects: number = 0;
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
        seen = reader.once(seen, 16, 16, start);
        name = reader.text(end, 1, 128);
        break;
      case 40:
        seen = reader.once(seen, 32, 32, start);
        oldestOpenEdit = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 56:
        seen = reader.once(seen, 128, 128, start);
        plannedObjects = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 190, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 62) !== 62) return reader.stop("missing", end);

  return { clientId, number, digest, name, oldestOpenEdit, plannedObjects, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeRunStarted = (writer: Writer, value: RunStarted): void => {
  writer.unknown(value.unknown, 190, "RunStarted.unknown");
  if (value.plannedObjects !== 0) {
    writer.unsigned(56, value.plannedObjects, 0, 4294967295, "RunStarted.plannedObjects");
  }
  {
    writer.unsigned(40, value.oldestOpenEdit, 1, 9007199254740991, "RunStarted.oldestOpenEdit");
  }
  {
    writer.text(34, value.name, 1, 128, "RunStarted.name");
  }
  {
    writer.bytes(26, value.digest, 32, 32, "RunStarted.digest");
  }
  {
    writer.unsigned(16, value.number, 1, 9007199254740991, "RunStarted.number");
  }
  {
    writer.text(10, value.clientId, 1, 64, "RunStarted.clientId");
  }
};

export const readRunEnded = (reader: Reader, end: number): RunEnded => {
  let clientId: string = "";
  let number: number = 0;
  let digest: Uint8Array = NO_BYTES;
  let run: number = 0;
  let oldestOpenEdit: number = 0;
  let reason: RunEnd = 0;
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
      case 32:
        seen = reader.once(seen, 16, 16, start);
        run = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 40:
        seen = reader.once(seen, 32, 32, start);
        oldestOpenEdit = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 56:
        seen = reader.once(seen, 128, 128, start);
        reason = reader.unsigned(end, 1, 2147483647);
        break;
      default:
        reader.skip(key, 190, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 190) !== 190) return reader.stop("missing", end);

  return { clientId, number, digest, run, oldestOpenEdit, reason, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeRunEnded = (writer: Writer, value: RunEnded): void => {
  writer.unknown(value.unknown, 190, "RunEnded.unknown");
  {
    writer.unsigned(56, value.reason, 1, 2147483647, "RunEnded.reason");
  }
  {
    writer.unsigned(40, value.oldestOpenEdit, 1, 9007199254740991, "RunEnded.oldestOpenEdit");
  }
  {
    writer.unsigned(32, value.run, 1, 9007199254740991, "RunEnded.run");
  }
  {
    writer.bytes(26, value.digest, 32, 32, "RunEnded.digest");
  }
  {
    writer.unsigned(16, value.number, 1, 9007199254740991, "RunEnded.number");
  }
  {
    writer.text(10, value.clientId, 1, 64, "RunEnded.clientId");
  }
};

export const readFieldBack = (reader: Reader, end: number): FieldBack => {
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
        writer = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { name, value, writer, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeFieldBack = (writer: Writer, value: FieldBack): void => {
  writer.unknown(value.unknown, 14, "FieldBack.unknown");
  if (value.writer !== 0) {
    writer.unsigned(24, value.writer, 0, 4294967295, "FieldBack.writer");
  }
  if (value.value !== undefined) {
    const before = writer.used;
    writeValue(writer, value.value);
    writer.message(18, before);
  }
  {
    writer.text(10, value.name, 1, 64, "FieldBack.name");
  }
};

export const readKept = (reader: Reader, end: number): Kept => {
  let field: string = "";
  let reason: KeptReason = 0;
  let writer: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        field = reader.text(end, 1, 64);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        reason = reader.unsigned(end, 1, 2147483647);
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        writer = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { field, reason, writer, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeKept = (writer: Writer, value: Kept): void => {
  writer.unknown(value.unknown, 14, "Kept.unknown");
  if (value.writer !== 0) {
    writer.unsigned(24, value.writer, 0, 4294967295, "Kept.writer");
  }
  {
    writer.unsigned(16, value.reason, 1, 2147483647, "Kept.reason");
  }
  {
    writer.text(10, value.field, 1, 64, "Kept.field");
  }
};

export const readUndoneObject = (reader: Reader, end: number): UndoneObject => {
  let objectId: string = "";
  const back: FieldBack[] = [];
  const keptFields: Kept[] = [];
  let place: Place | undefined = undefined;
  let placeStays: KeptReason = 0;
  let placeWriter: number = 0;
  let point: Point | undefined = undefined;
  let pointStays: KeptReason = 0;
  let pointWriter: number = 0;
  let objectStays: KeptReason = 0;
  let objectWriter: number = 0;
  let removed: boolean = false;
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
        reader.room(back.length, 1014, start);
        back.push(readFieldBack(reader, reader.message(end, 9007199254740991)));
        break;
      case 26:
        reader.room(keptFields.length, 1014, start);
        keptFields.push(readKept(reader, reader.message(end, 9007199254740991)));
        break;
      case 34:
        seen = reader.once(seen, 16, 16, start);
        place = readPlace(reader, reader.message(end, 9007199254740991));
        break;
      case 40:
        seen = reader.once(seen, 32, 32, start);
        placeStays = reader.unsigned(end, 0, 2147483647);
        break;
      case 48:
        seen = reader.once(seen, 64, 64, start);
        placeWriter = reader.unsigned(end, 0, 4294967295);
        break;
      case 58:
        seen = reader.once(seen, 128, 128, start);
        point = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      case 64:
        seen = reader.once(seen, 256, 256, start);
        pointStays = reader.unsigned(end, 0, 2147483647);
        break;
      case 72:
        seen = reader.once(seen, 512, 512, start);
        pointWriter = reader.unsigned(end, 0, 4294967295);
        break;
      case 80:
        seen = reader.once(seen, 1024, 1024, start);
        objectStays = reader.unsigned(end, 0, 2147483647);
        break;
      case 88:
        seen = reader.once(seen, 2048, 2048, start);
        objectWriter = reader.unsigned(end, 0, 4294967295);
        break;
      case 96:
        seen = reader.once(seen, 4096, 4096, start);
        removed = reader.unsigned(end, 0, 1) === 1;
        break;
      default:
        reader.skip(key, 8190, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { objectId, back, keptFields, place, placeStays, placeWriter, point, pointStays, pointWriter, objectStays, objectWriter, removed, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeUndoneObject = (writer: Writer, value: UndoneObject): void => {
  writer.unknown(value.unknown, 8190, "UndoneObject.unknown");
  if (value.removed) {
    writer.flag(96, value.removed);
  }
  if (value.objectWriter !== 0) {
    writer.unsigned(88, value.objectWriter, 0, 4294967295, "UndoneObject.objectWriter");
  }
  if (value.objectStays !== 0) {
    writer.unsigned(80, value.objectStays, 0, 2147483647, "UndoneObject.objectStays");
  }
  if (value.pointWriter !== 0) {
    writer.unsigned(72, value.pointWriter, 0, 4294967295, "UndoneObject.pointWriter");
  }
  if (value.pointStays !== 0) {
    writer.unsigned(64, value.pointStays, 0, 2147483647, "UndoneObject.pointStays");
  }
  if (value.point !== undefined) {
    const before = writer.used;
    writePoint(writer, value.point);
    writer.message(58, before);
  }
  if (value.placeWriter !== 0) {
    writer.unsigned(48, value.placeWriter, 0, 4294967295, "UndoneObject.placeWriter");
  }
  if (value.placeStays !== 0) {
    writer.unsigned(40, value.placeStays, 0, 2147483647, "UndoneObject.placeStays");
  }
  if (value.place !== undefined) {
    const before = writer.used;
    writePlace(writer, value.place);
    writer.message(34, before);
  }
  writer.count(value.keptFields.length, 1014, "UndoneObject.keptFields");

  for (let index = value.keptFields.length - 1; index >= 0; index -= 1) {
    const item = value.keptFields[index];

    if (item !== undefined) {
      const before = writer.used;
      writeKept(writer, item);
      writer.message(26, before);
    }
  }
  writer.count(value.back.length, 1014, "UndoneObject.back");

  for (let index = value.back.length - 1; index >= 0; index -= 1) {
    const item = value.back[index];

    if (item !== undefined) {
      const before = writer.used;
      writeFieldBack(writer, item);
      writer.message(18, before);
    }
  }
  {
    writer.text(10, value.objectId, 1, 64, "UndoneObject.objectId");
  }
};

export const readReturned = (reader: Reader, end: number): Returned => {
  let object: CanvasObject | undefined = undefined;
  let elsewhere: boolean = false;
  let clamped: boolean = false;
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
      case 16:
        seen = reader.once(seen, 4, 4, start);
        elsewhere = reader.unsigned(end, 0, 1) === 1;
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        clamped = reader.unsigned(end, 0, 1) === 1;
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if (object === undefined) return reader.stop("missing", end);

  return { object, elsewhere, clamped, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeReturned = (writer: Writer, value: Returned): void => {
  writer.unknown(value.unknown, 14, "Returned.unknown");
  if (value.clamped) {
    writer.flag(24, value.clamped);
  }
  if (value.elsewhere) {
    writer.flag(16, value.elsewhere);
  }
  {
    const before = writer.used;
    writeCanvasObject(writer, value.object);
    writer.message(10, before);
  }
};

export const readUndo = (reader: Reader, end: number): Undo => {
  let clientId: string = "";
  let number: number = 0;
  let digest: Uint8Array = NO_BYTES;
  let run: number = 0;
  let oldestOpenEdit: number = 0;
  const objects: UndoneObject[] = [];
  const returned: Returned[] = [];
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
      case 32:
        seen = reader.once(seen, 16, 16, start);
        run = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 40:
        seen = reader.once(seen, 32, 32, start);
        oldestOpenEdit = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 58:
        reader.room(objects.length, 20399, start);
        objects.push(readUndoneObject(reader, reader.message(end, 9007199254740991)));
        break;
      case 66:
        reader.room(returned.length, 20399, start);
        returned.push(readReturned(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 446, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 62) !== 62) return reader.stop("missing", end);

  return { clientId, number, digest, run, oldestOpenEdit, objects, returned, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeUndo = (writer: Writer, value: Undo): void => {
  writer.unknown(value.unknown, 446, "Undo.unknown");
  writer.count(value.returned.length, 20399, "Undo.returned");

  for (let index = value.returned.length - 1; index >= 0; index -= 1) {
    const item = value.returned[index];

    if (item !== undefined) {
      const before = writer.used;
      writeReturned(writer, item);
      writer.message(66, before);
    }
  }
  writer.count(value.objects.length, 20399, "Undo.objects");

  for (let index = value.objects.length - 1; index >= 0; index -= 1) {
    const item = value.objects[index];

    if (item !== undefined) {
      const before = writer.used;
      writeUndoneObject(writer, item);
      writer.message(58, before);
    }
  }
  {
    writer.unsigned(40, value.oldestOpenEdit, 1, 9007199254740991, "Undo.oldestOpenEdit");
  }
  {
    writer.unsigned(32, value.run, 1, 9007199254740991, "Undo.run");
  }
  {
    writer.bytes(26, value.digest, 32, 32, "Undo.digest");
  }
  {
    writer.unsigned(16, value.number, 1, 9007199254740991, "Undo.number");
  }
  {
    writer.text(10, value.clientId, 1, 64, "Undo.clientId");
  }
};

export const readAccessEnded = (reader: Reader, end: number): AccessEnded => {
  let personId: string = "";
  let endsRuns: boolean = false;
  let requestId: Uint8Array = NO_BYTES;
  let by: string = "";
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        personId = reader.text(end, 1, 64);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        endsRuns = reader.unsigned(end, 0, 1) === 1;
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        requestId = reader.bytes(end, 16, 16);
        break;
      case 34:
        seen = reader.once(seen, 16, 16, start);
        by = reader.text(end, 0, 64);
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 10) !== 10) return reader.stop("missing", end);

  return { personId, endsRuns, requestId, by, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeAccessEnded = (writer: Writer, value: AccessEnded): void => {
  writer.unknown(value.unknown, 30, "AccessEnded.unknown");
  if (value.by.length > 0) {
    writer.text(34, value.by, 0, 64, "AccessEnded.by");
  }
  {
    writer.bytes(26, value.requestId, 16, 16, "AccessEnded.requestId");
  }
  if (value.endsRuns) {
    writer.flag(16, value.endsRuns);
  }
  {
    writer.text(10, value.personId, 1, 64, "AccessEnded.personId");
  }
};

export const readClientsForgotten = (reader: Reader, end: number): ClientsForgotten => {
  let upTo: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        upTo = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { upTo, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeClientsForgotten = (writer: Writer, value: ClientsForgotten): void => {
  writer.unknown(value.unknown, 2, "ClientsForgotten.unknown");
  {
    writer.unsigned(8, value.upTo, 1, 9007199254740991, "ClientsForgotten.upTo");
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

export const readSnapshotField = (reader: Reader, end: number): SnapshotField => {
  let name: string = "";
  let value: Value | undefined = undefined;
  let writer: number = 0;
  let position: number = 0;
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
      case 32:
        seen = reader.once(seen, 16, 16, start);
        position = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 26) !== 26) return reader.stop("missing", end);
  if (value === undefined) return reader.stop("missing", end);

  return { name, value, writer, position, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSnapshotField = (writer: Writer, value: SnapshotField): void => {
  writer.unknown(value.unknown, 30, "SnapshotField.unknown");
  {
    writer.unsigned(32, value.position, 1, 9007199254740991, "SnapshotField.position");
  }
  {
    writer.unsigned(24, value.writer, 1, 4294967295, "SnapshotField.writer");
  }
  {
    const before = writer.used;
    writeValue(writer, value.value);
    writer.message(18, before);
  }
  {
    writer.text(10, value.name, 1, 64, "SnapshotField.name");
  }
};

export const readSnapshotObject = (reader: Reader, end: number): SnapshotObject => {
  let id: string = "";
  let type: string = "";
  const fields: SnapshotField[] = [];
  let gonePosition: number = 0;
  let place: Place | undefined = undefined;
  let placeWriter: number = 0;
  let placePosition: number = 0;
  let point: Point | undefined = undefined;
  let pointWriter: number = 0;
  let pointPosition: number = 0;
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
        fields.push(readSnapshotField(reader, reader.message(end, 9007199254740991)));
        break;
      case 32:
        seen = reader.once(seen, 16, 16, start);
        gonePosition = reader.unsigned(end, 0, 9007199254740991);
        break;
      case 42:
        seen = reader.once(seen, 32, 32, start);
        place = readPlace(reader, reader.message(end, 9007199254740991));
        break;
      case 48:
        seen = reader.once(seen, 64, 64, start);
        placeWriter = reader.unsigned(end, 1, 4294967295);
        break;
      case 56:
        seen = reader.once(seen, 128, 128, start);
        placePosition = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 66:
        seen = reader.once(seen, 256, 256, start);
        point = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      case 72:
        seen = reader.once(seen, 512, 512, start);
        pointWriter = reader.unsigned(end, 1, 4294967295);
        break;
      case 80:
        seen = reader.once(seen, 1024, 1024, start);
        pointPosition = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 2046, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 1734) !== 1734) return reader.stop("missing", end);
  if (place === undefined) return reader.stop("missing", end);
  if (point === undefined) return reader.stop("missing", end);

  return { id, type, fields, gonePosition, place, placeWriter, placePosition, point, pointWriter, pointPosition, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSnapshotObject = (writer: Writer, value: SnapshotObject): void => {
  writer.unknown(value.unknown, 2046, "SnapshotObject.unknown");
  {
    writer.unsigned(80, value.pointPosition, 1, 9007199254740991, "SnapshotObject.pointPosition");
  }
  {
    writer.unsigned(72, value.pointWriter, 1, 4294967295, "SnapshotObject.pointWriter");
  }
  {
    const before = writer.used;
    writePoint(writer, value.point);
    writer.message(66, before);
  }
  {
    writer.unsigned(56, value.placePosition, 1, 9007199254740991, "SnapshotObject.placePosition");
  }
  {
    writer.unsigned(48, value.placeWriter, 1, 4294967295, "SnapshotObject.placeWriter");
  }
  {
    const before = writer.used;
    writePlace(writer, value.place);
    writer.message(42, before);
  }
  if (value.gonePosition !== 0) {
    writer.unsigned(32, value.gonePosition, 0, 9007199254740991, "SnapshotObject.gonePosition");
  }
  writer.count(value.fields.length, 1014, "SnapshotObject.fields");

  for (let index = value.fields.length - 1; index >= 0; index -= 1) {
    const item = value.fields[index];

    if (item !== undefined) {
      const before = writer.used;
      writeSnapshotField(writer, item);
      writer.message(26, before);
    }
  }
  {
    writer.text(18, value.type, 1, 64, "SnapshotObject.type");
  }
  {
    writer.text(10, value.id, 1, 64, "SnapshotObject.id");
  }
};

export const readSavedNumber = (reader: Reader, end: number): SavedNumber => {
  let number: number = 0;
  let digest: Uint8Array = NO_BYTES;
  let position: number = 0;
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
      case 24:
        seen = reader.once(seen, 8, 8, start);
        position = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 14) !== 14) return reader.stop("missing", end);

  return { number, digest, position, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSavedNumber = (writer: Writer, value: SavedNumber): void => {
  writer.unknown(value.unknown, 14, "SavedNumber.unknown");
  {
    writer.unsigned(24, value.position, 1, 9007199254740991, "SavedNumber.position");
  }
  {
    writer.bytes(18, value.digest, 32, 32, "SavedNumber.digest");
  }
  {
    writer.unsigned(8, value.number, 1, 9007199254740991, "SavedNumber.number");
  }
};

export const readSnapshotClient = (reader: Reader, end: number): SnapshotClient => {
  let clientId: string = "";
  let floor: number = 0;
  const saved: SavedNumber[] = [];
  let lastSavedAt: number = 0;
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
        reader.room(saved.length, 1000000, start);
        saved.push(readSavedNumber(reader, reader.message(end, 9007199254740991)));
        break;
      case 32:
        seen = reader.once(seen, 16, 16, start);
        lastSavedAt = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 22) !== 22) return reader.stop("missing", end);

  return { clientId, floor, saved, lastSavedAt, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSnapshotClient = (writer: Writer, value: SnapshotClient): void => {
  writer.unknown(value.unknown, 30, "SnapshotClient.unknown");
  {
    writer.unsigned(32, value.lastSavedAt, 1, 9007199254740991, "SnapshotClient.lastSavedAt");
  }
  writer.count(value.saved.length, 1000000, "SnapshotClient.saved");

  for (let index = value.saved.length - 1; index >= 0; index -= 1) {
    const item = value.saved[index];

    if (item !== undefined) {
      const before = writer.used;
      writeSavedNumber(writer, item);
      writer.message(26, before);
    }
  }
  {
    writer.unsigned(16, value.floor, 1, 9007199254740991, "SnapshotClient.floor");
  }
  {
    writer.text(10, value.clientId, 1, 64, "SnapshotClient.clientId");
  }
};

export const readEarlierField = (reader: Reader, end: number): EarlierField => {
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
        writer = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { name, value, writer, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEarlierField = (writer: Writer, value: EarlierField): void => {
  writer.unknown(value.unknown, 14, "EarlierField.unknown");
  if (value.writer !== 0) {
    writer.unsigned(24, value.writer, 0, 4294967295, "EarlierField.writer");
  }
  if (value.value !== undefined) {
    const before = writer.used;
    writeValue(writer, value.value);
    writer.message(18, before);
  }
  {
    writer.text(10, value.name, 1, 64, "EarlierField.name");
  }
};

export const readEarlierMove = (reader: Reader, end: number): EarlierMove => {
  let place: Place | undefined = undefined;
  let placeWriter: number = 0;
  let point: Point | undefined = undefined;
  let pointWriter: number = 0;
  let movedAt: number = 0;
  let movedChange: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        place = readPlace(reader, reader.message(end, 9007199254740991));
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        placeWriter = reader.unsigned(end, 1, 4294967295);
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        point = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      case 32:
        seen = reader.once(seen, 16, 16, start);
        pointWriter = reader.unsigned(end, 1, 4294967295);
        break;
      case 40:
        seen = reader.once(seen, 32, 32, start);
        movedAt = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 48:
        seen = reader.once(seen, 64, 64, start);
        movedChange = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 126, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 52) !== 52) return reader.stop("missing", end);
  if (place === undefined) return reader.stop("missing", end);
  if (point === undefined) return reader.stop("missing", end);

  return { place, placeWriter, point, pointWriter, movedAt, movedChange, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEarlierMove = (writer: Writer, value: EarlierMove): void => {
  writer.unknown(value.unknown, 126, "EarlierMove.unknown");
  if (value.movedChange !== 0) {
    writer.unsigned(48, value.movedChange, 0, 4294967295, "EarlierMove.movedChange");
  }
  {
    writer.unsigned(40, value.movedAt, 1, 9007199254740991, "EarlierMove.movedAt");
  }
  {
    writer.unsigned(32, value.pointWriter, 1, 4294967295, "EarlierMove.pointWriter");
  }
  {
    const before = writer.used;
    writePoint(writer, value.point);
    writer.message(26, before);
  }
  {
    writer.unsigned(16, value.placeWriter, 1, 4294967295, "EarlierMove.placeWriter");
  }
  {
    const before = writer.used;
    writePlace(writer, value.place);
    writer.message(10, before);
  }
};

export const readEarlierOrder = (reader: Reader, end: number): EarlierOrder => {
  let order: Uint8Array = NO_BYTES;
  let writer: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        order = reader.bytes(end, 0, 64);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        writer = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { order, writer, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEarlierOrder = (writer: Writer, value: EarlierOrder): void => {
  writer.unknown(value.unknown, 6, "EarlierOrder.unknown");
  if (value.writer !== 0) {
    writer.unsigned(16, value.writer, 0, 4294967295, "EarlierOrder.writer");
  }
  if (value.order.length > 0) {
    writer.bytes(10, value.order, 0, 64, "EarlierOrder.order");
  }
};

export const readEarlierPoint = (reader: Reader, end: number): EarlierPoint => {
  let point: Point | undefined = undefined;
  let writer: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        point = readPoint(reader, reader.message(end, 9007199254740991));
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        writer = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { point, writer, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEarlierPoint = (writer: Writer, value: EarlierPoint): void => {
  writer.unknown(value.unknown, 6, "EarlierPoint.unknown");
  if (value.writer !== 0) {
    writer.unsigned(16, value.writer, 0, 4294967295, "EarlierPoint.writer");
  }
  if (value.point !== undefined) {
    const before = writer.used;
    writePoint(writer, value.point);
    writer.message(10, before);
  }
};

export const readMade = (reader: Reader, end: number): Made => {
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

export const writeMade = (writer: Writer, value: Made): void => {
  writer.unknown(value.unknown, 0, "Made.unknown");
};

export const readEarlierAncestors = (reader: Reader, end: number): EarlierAncestors => {
  const ancestors: Ancestor[] = [];
  let deletedAt: number = 0;
  let deletedChange: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(ancestors.length, 63, start);
        ancestors.push(readAncestor(reader, reader.message(end, 9007199254740991)));
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        deletedAt = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        deletedChange = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 4) !== 4) return reader.stop("missing", end);

  return { ancestors, deletedAt, deletedChange, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEarlierAncestors = (writer: Writer, value: EarlierAncestors): void => {
  writer.unknown(value.unknown, 14, "EarlierAncestors.unknown");
  if (value.deletedChange !== 0) {
    writer.unsigned(24, value.deletedChange, 0, 4294967295, "EarlierAncestors.deletedChange");
  }
  {
    writer.unsigned(16, value.deletedAt, 1, 9007199254740991, "EarlierAncestors.deletedAt");
  }
  writer.count(value.ancestors.length, 63, "EarlierAncestors.ancestors");

  for (let index = value.ancestors.length - 1; index >= 0; index -= 1) {
    const item = value.ancestors[index];

    if (item !== undefined) {
      const before = writer.used;
      writeAncestor(writer, item);
      writer.message(10, before);
    }
  }
};

export const readEarlier = (reader: Reader, end: number): Earlier => {
  let objectId: string = "";
  let kind: EarlierKind = UNKNOWN_CASE;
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
        seen = reader.once(seen, 508, 4, start);
        kind = { case: "made", value: readMade(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 508, 8, start);
        kind = { case: "object", value: readCanvasObject(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 508, 16, start);
        kind = { case: "ancestors", value: readEarlierAncestors(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 508, 32, start);
        kind = { case: "move", value: readEarlierMove(reader, reader.message(end, 9007199254740991)) };
        break;
      case 50:
        seen = reader.once(seen, 508, 64, start);
        kind = { case: "order", value: readEarlierOrder(reader, reader.message(end, 9007199254740991)) };
        break;
      case 58:
        seen = reader.once(seen, 508, 128, start);
        kind = { case: "point", value: readEarlierPoint(reader, reader.message(end, 9007199254740991)) };
        break;
      case 66:
        seen = reader.once(seen, 508, 256, start);
        kind = { case: "field", value: readEarlierField(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 510, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { objectId, kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEarlier = (writer: Writer, value: Earlier): void => {
  writer.unknown(value.unknown, 510, "Earlier.unknown");
  switch (value.kind.case) {
    case "made": {
      const before = writer.used;
      writeMade(writer, value.kind.value);
      writer.message(18, before);
      break;
    }
    case "object": {
      const before = writer.used;
      writeCanvasObject(writer, value.kind.value);
      writer.message(26, before);
      break;
    }
    case "ancestors": {
      const before = writer.used;
      writeEarlierAncestors(writer, value.kind.value);
      writer.message(34, before);
      break;
    }
    case "move": {
      const before = writer.used;
      writeEarlierMove(writer, value.kind.value);
      writer.message(42, before);
      break;
    }
    case "order": {
      const before = writer.used;
      writeEarlierOrder(writer, value.kind.value);
      writer.message(50, before);
      break;
    }
    case "point": {
      const before = writer.used;
      writeEarlierPoint(writer, value.kind.value);
      writer.message(58, before);
      break;
    }
    case "field": {
      const before = writer.used;
      writeEarlierField(writer, value.kind.value);
      writer.message(66, before);
      break;
    }
    case "unknown":
      break;
  }
  {
    writer.text(10, value.objectId, 1, 64, "Earlier.objectId");
  }
};

export const readSnapshotRun = (reader: Reader, end: number): SnapshotRun => {
  let author: number = 0;
  let stage: RunStage = 0;
  let closedAt: number = 0;
  let tooOld: boolean = false;
  const earlier: Earlier[] = [];
  let undoSize: number = 0;
  let undoItems: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        author = reader.unsigned(end, 1, 4294967295);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        stage = reader.unsigned(end, 1, 2147483647);
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        closedAt = reader.unsigned(end, 0, 9007199254740991);
        break;
      case 32:
        seen = reader.once(seen, 16, 16, start);
        tooOld = reader.unsigned(end, 0, 1) === 1;
        break;
      case 42:
        reader.room(earlier.length, 1000000, start);
        earlier.push(readEarlier(reader, reader.message(end, 9007199254740991)));
        break;
      case 48:
        seen = reader.once(seen, 64, 64, start);
        undoSize = reader.unsigned(end, 0, 9007199254740991);
        break;
      case 56:
        seen = reader.once(seen, 128, 128, start);
        undoItems = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 254, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { author, stage, closedAt, tooOld, earlier, undoSize, undoItems, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSnapshotRun = (writer: Writer, value: SnapshotRun): void => {
  writer.unknown(value.unknown, 254, "SnapshotRun.unknown");
  if (value.undoItems !== 0) {
    writer.unsigned(56, value.undoItems, 0, 4294967295, "SnapshotRun.undoItems");
  }
  if (value.undoSize !== 0) {
    writer.unsigned(48, value.undoSize, 0, 9007199254740991, "SnapshotRun.undoSize");
  }
  writer.count(value.earlier.length, 1000000, "SnapshotRun.earlier");

  for (let index = value.earlier.length - 1; index >= 0; index -= 1) {
    const item = value.earlier[index];

    if (item !== undefined) {
      const before = writer.used;
      writeEarlier(writer, item);
      writer.message(42, before);
    }
  }
  if (value.tooOld) {
    writer.flag(32, value.tooOld);
  }
  if (value.closedAt !== 0) {
    writer.unsigned(24, value.closedAt, 0, 9007199254740991, "SnapshotRun.closedAt");
  }
  {
    writer.unsigned(16, value.stage, 1, 2147483647, "SnapshotRun.stage");
  }
  {
    writer.unsigned(8, value.author, 1, 4294967295, "SnapshotRun.author");
  }
};

export const readLastStop = (reader: Reader, end: number): LastStop => {
  let agentId: string = "";
  let personId: string = "";
  let position: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        agentId = reader.text(end, 1, 64);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        personId = reader.text(end, 1, 64);
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        position = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 14) !== 14) return reader.stop("missing", end);

  return { agentId, personId, position, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeLastStop = (writer: Writer, value: LastStop): void => {
  writer.unknown(value.unknown, 14, "LastStop.unknown");
  {
    writer.unsigned(24, value.position, 1, 9007199254740991, "LastStop.position");
  }
  {
    writer.text(18, value.personId, 1, 64, "LastStop.personId");
  }
  {
    writer.text(10, value.agentId, 1, 64, "LastStop.agentId");
  }
};

export const readAccessEnd = (reader: Reader, end: number): AccessEnd => {
  let personId: string = "";
  let position: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        personId = reader.text(end, 1, 64);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        position = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { personId, position, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeAccessEnd = (writer: Writer, value: AccessEnd): void => {
  writer.unknown(value.unknown, 6, "AccessEnd.unknown");
  {
    writer.unsigned(16, value.position, 1, 9007199254740991, "AccessEnd.position");
  }
  {
    writer.text(10, value.personId, 1, 64, "AccessEnd.personId");
  }
};

export const readSnapshotPart = (reader: Reader, end: number): SnapshotPart => {
  let format: number = 0;
  let position: number = 0;
  let number: number = 0;
  let more: boolean = false;
  const writers: Author[] = [];
  const objects: SnapshotObject[] = [];
  const deletedIds: string[] = [];
  const clients: SnapshotClient[] = [];
  const runs: SnapshotRun[] = [];
  let forgottenRun: number = 0;
  const lastStops: LastStop[] = [];
  const accessEnds: AccessEnd[] = [];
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
      case 16:
        seen = reader.once(seen, 4, 4, start);
        position = reader.unsigned(end, 0, 9007199254740991);
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        number = reader.unsigned(end, 0, 4294967295);
        break;
      case 32:
        seen = reader.once(seen, 16, 16, start);
        more = reader.unsigned(end, 0, 1) === 1;
        break;
      case 42:
        reader.room(writers.length, 1000000, start);
        writers.push(readAuthor(reader, reader.message(end, 9007199254740991)));
        break;
      case 50:
        reader.room(objects.length, 1000000, start);
        objects.push(readSnapshotObject(reader, reader.message(end, 9007199254740991)));
        break;
      case 58:
        reader.room(deletedIds.length, 1000000, start);
        deletedIds.push(reader.text(end, 1, 64));
        break;
      case 66:
        reader.room(clients.length, 1000000, start);
        clients.push(readSnapshotClient(reader, reader.message(end, 9007199254740991)));
        break;
      case 74:
        reader.room(runs.length, 1000000, start);
        runs.push(readSnapshotRun(reader, reader.message(end, 9007199254740991)));
        break;
      case 80:
        seen = reader.once(seen, 1024, 1024, start);
        forgottenRun = reader.unsigned(end, 0, 9007199254740991);
        break;
      case 90:
        reader.room(lastStops.length, 1000000, start);
        lastStops.push(readLastStop(reader, reader.message(end, 9007199254740991)));
        break;
      case 98:
        reader.room(accessEnds.length, 1000000, start);
        accessEnds.push(readAccessEnd(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 8190, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { format, position, number, more, writers, objects, deletedIds, clients, runs, forgottenRun, lastStops, accessEnds, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSnapshotPart = (writer: Writer, value: SnapshotPart): void => {
  writer.unknown(value.unknown, 8190, "SnapshotPart.unknown");
  writer.count(value.accessEnds.length, 1000000, "SnapshotPart.accessEnds");

  for (let index = value.accessEnds.length - 1; index >= 0; index -= 1) {
    const item = value.accessEnds[index];

    if (item !== undefined) {
      const before = writer.used;
      writeAccessEnd(writer, item);
      writer.message(98, before);
    }
  }
  writer.count(value.lastStops.length, 1000000, "SnapshotPart.lastStops");

  for (let index = value.lastStops.length - 1; index >= 0; index -= 1) {
    const item = value.lastStops[index];

    if (item !== undefined) {
      const before = writer.used;
      writeLastStop(writer, item);
      writer.message(90, before);
    }
  }
  if (value.forgottenRun !== 0) {
    writer.unsigned(80, value.forgottenRun, 0, 9007199254740991, "SnapshotPart.forgottenRun");
  }
  writer.count(value.runs.length, 1000000, "SnapshotPart.runs");

  for (let index = value.runs.length - 1; index >= 0; index -= 1) {
    const item = value.runs[index];

    if (item !== undefined) {
      const before = writer.used;
      writeSnapshotRun(writer, item);
      writer.message(74, before);
    }
  }
  writer.count(value.clients.length, 1000000, "SnapshotPart.clients");

  for (let index = value.clients.length - 1; index >= 0; index -= 1) {
    const item = value.clients[index];

    if (item !== undefined) {
      const before = writer.used;
      writeSnapshotClient(writer, item);
      writer.message(66, before);
    }
  }
  writer.count(value.deletedIds.length, 1000000, "SnapshotPart.deletedIds");

  for (let index = value.deletedIds.length - 1; index >= 0; index -= 1) {
    const item = value.deletedIds[index];

    if (item !== undefined) {
      writer.text(58, item, 1, 64, "SnapshotPart.deletedIds");
    }
  }
  writer.count(value.objects.length, 1000000, "SnapshotPart.objects");

  for (let index = value.objects.length - 1; index >= 0; index -= 1) {
    const item = value.objects[index];

    if (item !== undefined) {
      const before = writer.used;
      writeSnapshotObject(writer, item);
      writer.message(50, before);
    }
  }
  writer.count(value.writers.length, 1000000, "SnapshotPart.writers");

  for (let index = value.writers.length - 1; index >= 0; index -= 1) {
    const item = value.writers[index];

    if (item !== undefined) {
      const before = writer.used;
      writeAuthor(writer, item);
      writer.message(42, before);
    }
  }
  if (value.more) {
    writer.flag(32, value.more);
  }
  if (value.number !== 0) {
    writer.unsigned(24, value.number, 0, 4294967295, "SnapshotPart.number");
  }
  if (value.position !== 0) {
    writer.unsigned(16, value.position, 0, 9007199254740991, "SnapshotPart.position");
  }
  {
    writer.unsigned(8, value.format, 1, 4294967295, "SnapshotPart.format");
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
  let upTo: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        upTo = reader.unsigned(end, 0, 9007199254740991);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { upTo, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeForgotten = (writer: Writer, value: Forgotten): void => {
  writer.unknown(value.unknown, 2, "Forgotten.unknown");
  if (value.upTo !== 0) {
    writer.unsigned(8, value.upTo, 0, 9007199254740991, "Forgotten.upTo");
  }
};

export const readCannotTell = (reader: Reader, end: number): CannotTell => {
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

export const writeCannotTell = (writer: Writer, value: CannotTell): void => {
  writer.unknown(value.unknown, 0, "CannotTell.unknown");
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

export const readUndone = (reader: Reader, end: number): Undone => {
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

export const writeUndone = (writer: Writer, value: Undone): void => {
  writer.unknown(value.unknown, 2, "Undone.unknown");
  {
    writer.unsigned(8, value.position, 1, 9007199254740991, "Undone.position");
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
        seen = reader.once(seen, 248, 8, start);
        outcome = { case: "saved", value: readSaved(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 248, 16, start);
        outcome = { case: "refused", value: readRefused(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 248, 32, start);
        outcome = { case: "forgotten", value: readForgotten(reader, reader.message(end, 9007199254740991)) };
        break;
      case 50:
        seen = reader.once(seen, 248, 64, start);
        outcome = { case: "undone", value: readUndone(reader, reader.message(end, 9007199254740991)) };
        break;
      case 58:
        seen = reader.once(seen, 248, 128, start);
        outcome = { case: "cannotTell", value: readCannotTell(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 254, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { clientId, editNumber, outcome, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeAnswer = (writer: Writer, value: Answer): void => {
  writer.unknown(value.unknown, 254, "Answer.unknown");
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
    case "undone": {
      const before = writer.used;
      writeUndone(writer, value.outcome.value);
      writer.message(50, before);
      break;
    }
    case "cannotTell": {
      const before = writer.used;
      writeCannotTell(writer, value.outcome.value);
      writer.message(58, before);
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

export const readQuestion = (reader: Reader, end: number): Question => {
  let editNumber: number = 0;
  let digest: Uint8Array = NO_BYTES;
  let madeIn: string = "";
  let madeAt: number = 0;
  let random: Uint8Array = NO_BYTES;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        editNumber = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        digest = reader.bytes(end, 32, 32);
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        madeIn = reader.text(end, 1, 64);
        break;
      case 32:
        seen = reader.once(seen, 16, 16, start);
        madeAt = reader.unsigned(end, 0, 281474976710655);
        break;
      case 42:
        seen = reader.once(seen, 32, 32, start);
        random = reader.bytes(end, 16, 16);
        break;
      default:
        reader.skip(key, 62, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 46) !== 46) return reader.stop("missing", end);

  return { editNumber, digest, madeIn, madeAt, random, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeQuestion = (writer: Writer, value: Question): void => {
  writer.unknown(value.unknown, 62, "Question.unknown");
  {
    writer.bytes(42, value.random, 16, 16, "Question.random");
  }
  if (value.madeAt !== 0) {
    writer.unsigned(32, value.madeAt, 0, 281474976710655, "Question.madeAt");
  }
  {
    writer.text(26, value.madeIn, 1, 64, "Question.madeIn");
  }
  {
    writer.bytes(18, value.digest, 32, 32, "Question.digest");
  }
  {
    writer.unsigned(8, value.editNumber, 1, 9007199254740991, "Question.editNumber");
  }
};

export const readNotInLog = (reader: Reader, end: number): NotInLog => {
  let upTo: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        upTo = reader.unsigned(end, 0, 9007199254740991);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { upTo, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeNotInLog = (writer: Writer, value: NotInLog): void => {
  writer.unknown(value.unknown, 2, "NotInLog.unknown");
  if (value.upTo !== 0) {
    writer.unsigned(8, value.upTo, 0, 9007199254740991, "NotInLog.upTo");
  }
};

export const readFound = (reader: Reader, end: number): Found => {
  let editNumber: number = 0;
  let random: Uint8Array = NO_BYTES;
  let outcome: FoundOutcome = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        editNumber = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        random = reader.bytes(end, 16, 16);
        break;
      case 26:
        seen = reader.once(seen, 120, 8, start);
        outcome = { case: "saved", value: readSaved(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 120, 16, start);
        outcome = { case: "notInLog", value: readNotInLog(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 120, 32, start);
        outcome = { case: "cannotTell", value: readCannotTell(reader, reader.message(end, 9007199254740991)) };
        break;
      case 50:
        seen = reader.once(seen, 120, 64, start);
        outcome = { case: "refused", value: readRefused(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 126, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { editNumber, random, outcome, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeFound = (writer: Writer, value: Found): void => {
  writer.unknown(value.unknown, 126, "Found.unknown");
  switch (value.outcome.case) {
    case "saved": {
      const before = writer.used;
      writeSaved(writer, value.outcome.value);
      writer.message(26, before);
      break;
    }
    case "notInLog": {
      const before = writer.used;
      writeNotInLog(writer, value.outcome.value);
      writer.message(34, before);
      break;
    }
    case "cannotTell": {
      const before = writer.used;
      writeCannotTell(writer, value.outcome.value);
      writer.message(42, before);
      break;
    }
    case "refused": {
      const before = writer.used;
      writeRefused(writer, value.outcome.value);
      writer.message(50, before);
      break;
    }
    case "unknown":
      break;
  }
  {
    writer.bytes(18, value.random, 16, 16, "Found.random");
  }
  {
    writer.unsigned(8, value.editNumber, 1, 9007199254740991, "Found.editNumber");
  }
};

export const readHello = (reader: Reader, end: number): Hello => {
  let protocol: number = 0;
  let clientId: string = "";
  let historyId: string = "";
  let position: number = 0;
  let page: Uint8Array = NO_BYTES;
  let pass: string = "";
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
      case 42:
        seen = reader.once(seen, 32, 32, start);
        page = reader.bytes(end, 0, 16);
        break;
      case 50:
        seen = reader.once(seen, 64, 64, start);
        pass = reader.text(end, 0, 4096);
        break;
      default:
        reader.skip(key, 126, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { protocol, clientId, historyId, position, page, pass, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeHello = (writer: Writer, value: Hello): void => {
  writer.unknown(value.unknown, 126, "Hello.unknown");
  if (value.pass.length > 0) {
    writer.text(50, value.pass, 0, 4096, "Hello.pass");
  }
  if (value.page.length > 0) {
    writer.bytes(42, value.page, 0, 16, "Hello.page");
  }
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

export const readNewPass = (reader: Reader, end: number): NewPass => {
  let pass: string = "";
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        pass = reader.text(end, 1, 4096);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { pass, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeNewPass = (writer: Writer, value: NewPass): void => {
  writer.unknown(value.unknown, 2, "NewPass.unknown");
  {
    writer.text(10, value.pass, 1, 4096, "NewPass.pass");
  }
};

export const readDragPreview = (reader: Reader, end: number): DragPreview => {
  let objectId: string = "";
  const fields: Field[] = [];
  let nextEdit: number = 0;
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
      case 24:
        seen = reader.once(seen, 8, 8, start);
        nextEdit = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 10) !== 10) return reader.stop("missing", end);

  return { objectId, fields, nextEdit, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeDragPreview = (writer: Writer, value: DragPreview): void => {
  writer.unknown(value.unknown, 14, "DragPreview.unknown");
  {
    writer.unsigned(24, value.nextEdit, 1, 9007199254740991, "DragPreview.nextEdit");
  }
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

export const readMark = (reader: Reader, end: number): Mark => {
  let bytes: Uint8Array = NO_BYTES;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        bytes = reader.bytes(end, 8, 8);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { bytes, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeMark = (writer: Writer, value: Mark): void => {
  writer.unknown(value.unknown, 2, "Mark.unknown");
  {
    writer.bytes(10, value.bytes, 8, 8, "Mark.bytes");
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

export const readHold = (reader: Reader, end: number): Hold => {
  let grab: number = 0;
  const objectIds: string[] = [];
  let over: boolean = false;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        grab = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 18:
        reader.room(objectIds.length, 100, start);
        objectIds.push(reader.text(end, 1, 64));
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        over = reader.unsigned(end, 0, 1) === 1;
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { grab, objectIds, over, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeHold = (writer: Writer, value: Hold): void => {
  writer.unknown(value.unknown, 14, "Hold.unknown");
  if (value.over) {
    writer.flag(24, value.over);
  }
  writer.count(value.objectIds.length, 100, "Hold.objectIds");

  for (let index = value.objectIds.length - 1; index >= 0; index -= 1) {
    const item = value.objectIds[index];

    if (item !== undefined) {
      writer.text(18, item, 1, 64, "Hold.objectIds");
    }
  }
  {
    writer.unsigned(8, value.grab, 1, 9007199254740991, "Hold.grab");
  }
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
        seen = reader.once(seen, 1020, 4, start);
        kind = { case: "hello", value: readHello(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 1020, 8, start);
        kind = { case: "edit", value: readEdit(reader, reader.message(end, 1048576)) };
        break;
      case 34:
        seen = reader.once(seen, 1020, 16, start);
        kind = { case: "drag", value: readDragPreview(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 1020, 32, start);
        kind = { case: "ping", value: readPing(reader, reader.message(end, 9007199254740991)) };
        break;
      case 50:
        seen = reader.once(seen, 1020, 64, start);
        kind = { case: "mark", value: readMark(reader, reader.message(end, 9007199254740991)) };
        break;
      case 58:
        seen = reader.once(seen, 1020, 128, start);
        kind = { case: "hold", value: readHold(reader, reader.message(end, 9007199254740991)) };
        break;
      case 66:
        seen = reader.once(seen, 1020, 256, start);
        kind = { case: "question", value: readQuestion(reader, reader.message(end, 9007199254740991)) };
        break;
      case 74:
        seen = reader.once(seen, 1020, 512, start);
        kind = { case: "newPass", value: readNewPass(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 1022, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { oldestOpenEdit, kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeClientMessage = (writer: Writer, value: ClientMessage): void => {
  writer.unknown(value.unknown, 1022, "ClientMessage.unknown");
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
    case "mark": {
      const before = writer.used;
      writeMark(writer, value.kind.value);
      writer.message(50, before);
      break;
    }
    case "hold": {
      const before = writer.used;
      writeHold(writer, value.kind.value);
      writer.message(58, before);
      break;
    }
    case "question": {
      const before = writer.used;
      writeQuestion(writer, value.kind.value);
      writer.message(66, before);
      break;
    }
    case "newPass": {
      const before = writer.used;
      writeNewPass(writer, value.kind.value);
      writer.message(74, before);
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
  let you: Sender | undefined = undefined;
  let clientId: string = "";
  let historyId: string = "";
  let position: number = 0;
  let unreadUpTo: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        you = readSender(reader, reader.message(end, 9007199254740991));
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
      case 40:
        seen = reader.once(seen, 32, 32, start);
        unreadUpTo = reader.unsigned(end, 0, 9007199254740991);
        break;
      default:
        reader.skip(key, 62, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 12) !== 12) return reader.stop("missing", end);
  if (you === undefined) return reader.stop("missing", end);

  return { you, clientId, historyId, position, unreadUpTo, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeWelcome = (writer: Writer, value: Welcome): void => {
  writer.unknown(value.unknown, 62, "Welcome.unknown");
  if (value.unreadUpTo !== 0) {
    writer.unsigned(40, value.unreadUpTo, 0, 9007199254740991, "Welcome.unreadUpTo");
  }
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
    writeSender(writer, value.you);
    writer.message(10, before);
  }
};

export const readPeerDrag = (reader: Reader, end: number): PeerDrag => {
  let sender: Sender | undefined = undefined;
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
        sender = readSender(reader, reader.message(end, 9007199254740991));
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
  if (sender === undefined) return reader.stop("missing", end);
  if (drag === undefined) return reader.stop("missing", end);

  return { sender, clientId, drag, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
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
    writeSender(writer, value.sender);
    writer.message(10, before);
  }
};

export const readDragsOver = (reader: Reader, end: number): DragsOver => {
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

export const writeDragsOver = (writer: Writer, value: DragsOver): void => {
  writer.unknown(value.unknown, 0, "DragsOver.unknown");
};

export const readEntryPart = (reader: Reader, end: number): EntryPart => {
  let position: number = 0;
  let offset: number = 0;
  let size: number = 0;
  let bytes: Uint8Array = NO_BYTES;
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
      case 16:
        seen = reader.once(seen, 4, 4, start);
        offset = reader.unsigned(end, 0, 4294967295);
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        size = reader.unsigned(end, 1, 4294967295);
        break;
      case 34:
        seen = reader.once(seen, 16, 16, start);
        bytes = reader.bytes(end, 1, 8192);
        break;
      default:
        reader.skip(key, 30, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 26) !== 26) return reader.stop("missing", end);

  return { position, offset, size, bytes, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEntryPart = (writer: Writer, value: EntryPart): void => {
  writer.unknown(value.unknown, 30, "EntryPart.unknown");
  {
    writer.bytes(34, value.bytes, 1, 8192, "EntryPart.bytes");
  }
  {
    writer.unsigned(24, value.size, 1, 4294967295, "EntryPart.size");
  }
  if (value.offset !== 0) {
    writer.unsigned(16, value.offset, 0, 4294967295, "EntryPart.offset");
  }
  {
    writer.unsigned(8, value.position, 1, 9007199254740991, "EntryPart.position");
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

export const readHoldGranted = (reader: Reader, end: number): HoldGranted => {
  let grab: number = 0;
  let lifeMs: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        grab = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        lifeMs = reader.unsigned(end, 1, 4294967295);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { grab, lifeMs, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeHoldGranted = (writer: Writer, value: HoldGranted): void => {
  writer.unknown(value.unknown, 6, "HoldGranted.unknown");
  {
    writer.unsigned(16, value.lifeMs, 1, 4294967295, "HoldGranted.lifeMs");
  }
  {
    writer.unsigned(8, value.grab, 1, 9007199254740991, "HoldGranted.grab");
  }
};

export const readPassWanted = (reader: Reader, end: number): PassWanted => {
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

export const writePassWanted = (writer: Writer, value: PassWanted): void => {
  writer.unknown(value.unknown, 0, "PassWanted.unknown");
};

export const readRights = (reader: Reader, end: number): Rights => {
  let canView: boolean = false;
  let canComment: boolean = false;
  let canSuggest: boolean = false;
  let canEdit: boolean = false;
  let canApprove: boolean = false;
  let canExport: boolean = false;
  let canAdmin: boolean = false;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        canView = reader.unsigned(end, 0, 1) === 1;
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        canComment = reader.unsigned(end, 0, 1) === 1;
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        canSuggest = reader.unsigned(end, 0, 1) === 1;
        break;
      case 32:
        seen = reader.once(seen, 16, 16, start);
        canEdit = reader.unsigned(end, 0, 1) === 1;
        break;
      case 40:
        seen = reader.once(seen, 32, 32, start);
        canApprove = reader.unsigned(end, 0, 1) === 1;
        break;
      case 48:
        seen = reader.once(seen, 64, 64, start);
        canExport = reader.unsigned(end, 0, 1) === 1;
        break;
      case 56:
        seen = reader.once(seen, 128, 128, start);
        canAdmin = reader.unsigned(end, 0, 1) === 1;
        break;
      default:
        reader.skip(key, 254, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { canView, canComment, canSuggest, canEdit, canApprove, canExport, canAdmin, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeRights = (writer: Writer, value: Rights): void => {
  writer.unknown(value.unknown, 254, "Rights.unknown");
  if (value.canAdmin) {
    writer.flag(56, value.canAdmin);
  }
  if (value.canExport) {
    writer.flag(48, value.canExport);
  }
  if (value.canApprove) {
    writer.flag(40, value.canApprove);
  }
  if (value.canEdit) {
    writer.flag(32, value.canEdit);
  }
  if (value.canSuggest) {
    writer.flag(24, value.canSuggest);
  }
  if (value.canComment) {
    writer.flag(16, value.canComment);
  }
  if (value.canView) {
    writer.flag(8, value.canView);
  }
};

export const readRefusedHeld = (reader: Reader, end: number): RefusedHeld => {
  let clientId: string = "";
  let editNumber: number = 0;
  const held: Held[] = [];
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
        reader.room(held.length, 8, start);
        held.push(readHeld(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { clientId, editNumber, held, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeRefusedHeld = (writer: Writer, value: RefusedHeld): void => {
  writer.unknown(value.unknown, 14, "RefusedHeld.unknown");
  writer.count(value.held.length, 8, "RefusedHeld.held");

  for (let index = value.held.length - 1; index >= 0; index -= 1) {
    const item = value.held[index];

    if (item !== undefined) {
      const before = writer.used;
      writeHeld(writer, item);
      writer.message(26, before);
    }
  }
  {
    writer.unsigned(16, value.editNumber, 1, 9007199254740991, "RefusedHeld.editNumber");
  }
  {
    writer.text(10, value.clientId, 1, 64, "RefusedHeld.clientId");
  }
};

export const readHeld = (reader: Reader, end: number): Held => {
  let objectId: string = "";
  let holder: Sender | undefined = undefined;
  let leftMs: number = 0;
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
        holder = readSender(reader, reader.message(end, 9007199254740991));
        break;
      case 24:
        seen = reader.once(seen, 8, 8, start);
        leftMs = reader.unsigned(end, 1, 4294967295);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 10) !== 10) return reader.stop("missing", end);
  if (holder === undefined) return reader.stop("missing", end);

  return { objectId, holder, leftMs, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeHeld = (writer: Writer, value: Held): void => {
  writer.unknown(value.unknown, 14, "Held.unknown");
  {
    writer.unsigned(24, value.leftMs, 1, 4294967295, "Held.leftMs");
  }
  {
    const before = writer.used;
    writeSender(writer, value.holder);
    writer.message(18, before);
  }
  {
    writer.text(10, value.objectId, 1, 64, "Held.objectId");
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

export const readLater = (reader: Reader, end: number): Later => {
  let editNumber: number = 0;
  let reason: LaterReason = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        editNumber = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        reason = reader.unsigned(end, 0, 2147483647);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { editNumber, reason, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeLater = (writer: Writer, value: Later): void => {
  writer.unknown(value.unknown, 6, "Later.unknown");
  if (value.reason !== 0) {
    writer.unsigned(16, value.reason, 0, 2147483647, "Later.reason");
  }
  {
    writer.unsigned(8, value.editNumber, 1, 9007199254740991, "Later.editNumber");
  }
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
        seen = reader.once(seen, 131070, 2, start);
        kind = { case: "welcome", value: readWelcome(reader, reader.message(end, 9007199254740991)) };
        break;
      case 18:
        seen = reader.once(seen, 131070, 4, start);
        kind = { case: "entries", value: readEntries(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 131070, 8, start);
        kind = { case: "answer", value: readAnswer(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 131070, 16, start);
        kind = { case: "reconnect", value: readReconnect(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 131070, 32, start);
        kind = { case: "drag", value: readPeerDrag(reader, reader.message(end, 9007199254740991)) };
        break;
      case 50:
        seen = reader.once(seen, 131070, 64, start);
        kind = { case: "compressed", value: readCompressed(reader, reader.message(end, 9007199254740991)) };
        break;
      case 58:
        seen = reader.once(seen, 131070, 128, start);
        kind = { case: "pong", value: readPong(reader, reader.message(end, 9007199254740991)) };
        break;
      case 66:
        seen = reader.once(seen, 131070, 256, start);
        kind = { case: "later", value: readLater(reader, reader.message(end, 9007199254740991)) };
        break;
      case 74:
        seen = reader.once(seen, 131070, 512, start);
        kind = { case: "part", value: readEntryPart(reader, reader.message(end, 9007199254740991)) };
        break;
      case 82:
        seen = reader.once(seen, 131070, 1024, start);
        kind = { case: "dragsOver", value: readDragsOver(reader, reader.message(end, 9007199254740991)) };
        break;
      case 90:
        seen = reader.once(seen, 131070, 2048, start);
        kind = { case: "mark", value: readMark(reader, reader.message(end, 9007199254740991)) };
        break;
      case 98:
        seen = reader.once(seen, 131070, 4096, start);
        kind = { case: "holdGranted", value: readHoldGranted(reader, reader.message(end, 9007199254740991)) };
        break;
      case 106:
        seen = reader.once(seen, 131070, 8192, start);
        kind = { case: "refusedHeld", value: readRefusedHeld(reader, reader.message(end, 9007199254740991)) };
        break;
      case 114:
        seen = reader.once(seen, 131070, 16384, start);
        kind = { case: "found", value: readFound(reader, reader.message(end, 9007199254740991)) };
        break;
      case 122:
        seen = reader.once(seen, 131070, 32768, start);
        kind = { case: "passWanted", value: readPassWanted(reader, reader.message(end, 9007199254740991)) };
        break;
      case 130:
        seen = reader.once(seen, 131070, 65536, start);
        kind = { case: "rights", value: readRights(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 131070, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeServerMessage = (writer: Writer, value: ServerMessage): void => {
  writer.unknown(value.unknown, 131070, "ServerMessage.unknown");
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
    case "later": {
      const before = writer.used;
      writeLater(writer, value.kind.value);
      writer.message(66, before);
      break;
    }
    case "part": {
      const before = writer.used;
      writeEntryPart(writer, value.kind.value);
      writer.message(74, before);
      break;
    }
    case "dragsOver": {
      const before = writer.used;
      writeDragsOver(writer, value.kind.value);
      writer.message(82, before);
      break;
    }
    case "mark": {
      const before = writer.used;
      writeMark(writer, value.kind.value);
      writer.message(90, before);
      break;
    }
    case "holdGranted": {
      const before = writer.used;
      writeHoldGranted(writer, value.kind.value);
      writer.message(98, before);
      break;
    }
    case "refusedHeld": {
      const before = writer.used;
      writeRefusedHeld(writer, value.kind.value);
      writer.message(106, before);
      break;
    }
    case "found": {
      const before = writer.used;
      writeFound(writer, value.kind.value);
      writer.message(114, before);
      break;
    }
    case "passWanted": {
      const before = writer.used;
      writePassWanted(writer, value.kind.value);
      writer.message(122, before);
      break;
    }
    case "rights": {
      const before = writer.used;
      writeRights(writer, value.kind.value);
      writer.message(130, before);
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

export const hasUnknownSender = (value: Sender): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  (value.agent !== undefined && hasUnknownSenderAgent(value.agent));

export const hasUnknownSenderAgent = (value: SenderAgent): boolean =>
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

export const hasUnknownStartRun = (value: StartRun): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownEndRun = (value: EndRun): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownRunEnd(value.reason);

export const hasUnknownKindEndRun = (value: EndRun): boolean =>
  !isKnownRunEnd(value.reason);

export const hasUnknownUndoRun = (value: UndoRun): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownRunRequest = (value: RunRequest): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "startRun" && hasUnknownStartRun(value.kind.value)) ||
  (value.kind.case === "endRun" && hasUnknownEndRun(value.kind.value)) ||
  (value.kind.case === "undoRun" && hasUnknownUndoRun(value.kind.value));

export const hasUnknownKindRunRequest = (value: RunRequest): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "endRun" && hasUnknownKindEndRun(value.kind.value));

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. */
export const hasUnknownEdit = (value: Edit): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.changes.some(hasUnknownChange) ||
  (value.request !== undefined && hasUnknownRunRequest(value.request));

/** Whether a oneof or an enum in here has a value that this schema does not have. */
export const hasUnknownKindEdit = (value: Edit): boolean =>
  value.changes.some(hasUnknownKindChange) ||
  (value.request !== undefined && hasUnknownKindRunRequest(value.request));

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. */
export const hasUnknownEditContent = (value: EditContent): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.changes.some(hasUnknownChange) ||
  (value.request !== undefined && hasUnknownRunRequest(value.request));

/** Whether a oneof or an enum in here has a value that this schema does not have. */
export const hasUnknownKindEditContent = (value: EditContent): boolean =>
  value.changes.some(hasUnknownKindChange) ||
  (value.request !== undefined && hasUnknownKindRunRequest(value.request));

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
  (value.kind.case === "edit" && hasUnknownKindSavedEdit(value.kind.value)) ||
  (value.kind.case === "runEnded" && hasUnknownKindRunEnded(value.kind.value)) ||
  (value.kind.case === "undo" && hasUnknownKindUndo(value.kind.value));

export const hasUnknownSavedEdit = (value: SavedEdit): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.changes.some(hasUnknownStoredChange);

export const hasUnknownKindSavedEdit = (value: SavedEdit): boolean =>
  value.changes.some(hasUnknownKindStoredChange);

export const hasUnknownRunStarted = (value: RunStarted): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownRunEnded = (value: RunEnded): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownRunEnd(value.reason);

export const hasUnknownKindRunEnded = (value: RunEnded): boolean =>
  !isKnownRunEnd(value.reason);

export const hasUnknownFieldBack = (value: FieldBack): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  (value.value !== undefined && hasUnknownValue(value.value));

export const hasUnknownKindFieldBack = (value: FieldBack): boolean =>
  (value.value !== undefined && hasUnknownKindValue(value.value));

export const hasUnknownKept = (value: Kept): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownKeptReason(value.reason);

export const hasUnknownKindKept = (value: Kept): boolean =>
  !isKnownKeptReason(value.reason);

export const hasUnknownUndoneObject = (value: UndoneObject): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.back.some(hasUnknownFieldBack) ||
  value.keptFields.some(hasUnknownKept) ||
  (value.place !== undefined && hasUnknownPlace(value.place)) ||
  !isKnownKeptReason(value.placeStays) ||
  (value.point !== undefined && hasUnknownPoint(value.point)) ||
  !isKnownKeptReason(value.pointStays) ||
  !isKnownKeptReason(value.objectStays);

export const hasUnknownKindUndoneObject = (value: UndoneObject): boolean =>
  value.back.some(hasUnknownKindFieldBack) ||
  value.keptFields.some(hasUnknownKindKept) ||
  !isKnownKeptReason(value.placeStays) ||
  !isKnownKeptReason(value.pointStays) ||
  !isKnownKeptReason(value.objectStays);

export const hasUnknownReturned = (value: Returned): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownCanvasObject(value.object);

export const hasUnknownKindReturned = (value: Returned): boolean =>
  hasUnknownKindCanvasObject(value.object);

export const hasUnknownUndo = (value: Undo): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.objects.some(hasUnknownUndoneObject) ||
  value.returned.some(hasUnknownReturned);

export const hasUnknownKindUndo = (value: Undo): boolean =>
  value.objects.some(hasUnknownKindUndoneObject) ||
  value.returned.some(hasUnknownKindReturned);

export const hasUnknownAccessEnded = (value: AccessEnded): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownClientsForgotten = (value: ClientsForgotten): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownEntries = (value: Entries): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownSnapshotField = (value: SnapshotField): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownValue(value.value);

export const hasUnknownKindSnapshotField = (value: SnapshotField): boolean =>
  hasUnknownKindValue(value.value);

export const hasUnknownSnapshotObject = (value: SnapshotObject): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.fields.some(hasUnknownSnapshotField) ||
  hasUnknownPlace(value.place) ||
  hasUnknownPoint(value.point);

export const hasUnknownKindSnapshotObject = (value: SnapshotObject): boolean =>
  value.fields.some(hasUnknownKindSnapshotField);

export const hasUnknownSavedNumber = (value: SavedNumber): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownSnapshotClient = (value: SnapshotClient): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.saved.some(hasUnknownSavedNumber);

export const hasUnknownEarlierField = (value: EarlierField): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  (value.value !== undefined && hasUnknownValue(value.value));

export const hasUnknownKindEarlierField = (value: EarlierField): boolean =>
  (value.value !== undefined && hasUnknownKindValue(value.value));

export const hasUnknownEarlierMove = (value: EarlierMove): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownPlace(value.place) ||
  hasUnknownPoint(value.point);

export const hasUnknownEarlierOrder = (value: EarlierOrder): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownEarlierPoint = (value: EarlierPoint): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  (value.point !== undefined && hasUnknownPoint(value.point));

export const hasUnknownMade = (value: Made): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownEarlierAncestors = (value: EarlierAncestors): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.ancestors.some(hasUnknownAncestor);

export const hasUnknownEarlier = (value: Earlier): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "made" && hasUnknownMade(value.kind.value)) ||
  (value.kind.case === "object" && hasUnknownCanvasObject(value.kind.value)) ||
  (value.kind.case === "ancestors" && hasUnknownEarlierAncestors(value.kind.value)) ||
  (value.kind.case === "move" && hasUnknownEarlierMove(value.kind.value)) ||
  (value.kind.case === "order" && hasUnknownEarlierOrder(value.kind.value)) ||
  (value.kind.case === "point" && hasUnknownEarlierPoint(value.kind.value)) ||
  (value.kind.case === "field" && hasUnknownEarlierField(value.kind.value));

export const hasUnknownKindEarlier = (value: Earlier): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "object" && hasUnknownKindCanvasObject(value.kind.value)) ||
  (value.kind.case === "field" && hasUnknownKindEarlierField(value.kind.value));

export const hasUnknownSnapshotRun = (value: SnapshotRun): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownRunStage(value.stage) ||
  value.earlier.some(hasUnknownEarlier);

export const hasUnknownKindSnapshotRun = (value: SnapshotRun): boolean =>
  !isKnownRunStage(value.stage) ||
  value.earlier.some(hasUnknownKindEarlier);

export const hasUnknownLastStop = (value: LastStop): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownAccessEnd = (value: AccessEnd): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. */
export const hasUnknownSnapshotPart = (value: SnapshotPart): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.writers.some(hasUnknownAuthor) ||
  value.objects.some(hasUnknownSnapshotObject) ||
  value.clients.some(hasUnknownSnapshotClient) ||
  value.runs.some(hasUnknownSnapshotRun) ||
  value.lastStops.some(hasUnknownLastStop) ||
  value.accessEnds.some(hasUnknownAccessEnd);

/** Whether a oneof or an enum in here has a value that this schema does not have. */
export const hasUnknownKindSnapshotPart = (value: SnapshotPart): boolean =>
  value.objects.some(hasUnknownKindSnapshotObject) ||
  value.runs.some(hasUnknownKindSnapshotRun);

export const hasUnknownSaved = (value: Saved): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownForgotten = (value: Forgotten): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownCannotTell = (value: CannotTell): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownRefused = (value: Refused): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownRefusalReason(value.reason);

export const hasUnknownKindRefused = (value: Refused): boolean =>
  !isKnownRefusalReason(value.reason);

export const hasUnknownUndone = (value: Undone): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownAnswer = (value: Answer): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.outcome.case === "unknown" ||
  (value.outcome.case === "saved" && hasUnknownSaved(value.outcome.value)) ||
  (value.outcome.case === "refused" && hasUnknownRefused(value.outcome.value)) ||
  (value.outcome.case === "forgotten" && hasUnknownForgotten(value.outcome.value)) ||
  (value.outcome.case === "undone" && hasUnknownUndone(value.outcome.value)) ||
  (value.outcome.case === "cannotTell" && hasUnknownCannotTell(value.outcome.value));

export const hasUnknownKindAnswer = (value: Answer): boolean =>
  value.outcome.case === "unknown" ||
  (value.outcome.case === "refused" && hasUnknownKindRefused(value.outcome.value));

export const hasUnknownQuestion = (value: Question): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownNotInLog = (value: NotInLog): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownFound = (value: Found): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.outcome.case === "unknown" ||
  (value.outcome.case === "saved" && hasUnknownSaved(value.outcome.value)) ||
  (value.outcome.case === "notInLog" && hasUnknownNotInLog(value.outcome.value)) ||
  (value.outcome.case === "cannotTell" && hasUnknownCannotTell(value.outcome.value)) ||
  (value.outcome.case === "refused" && hasUnknownRefused(value.outcome.value));

export const hasUnknownKindFound = (value: Found): boolean =>
  value.outcome.case === "unknown" ||
  (value.outcome.case === "refused" && hasUnknownKindRefused(value.outcome.value));

export const hasUnknownHello = (value: Hello): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownNewPass = (value: NewPass): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownDragPreview = (value: DragPreview): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.fields.some(hasUnknownField);

export const hasUnknownKindDragPreview = (value: DragPreview): boolean =>
  value.fields.some(hasUnknownKindField);

export const hasUnknownMark = (value: Mark): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownPing = (value: Ping): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownHold = (value: Hold): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. It does not look into Edit. */
export const hasUnknownClientMessage = (value: ClientMessage): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "hello" && hasUnknownHello(value.kind.value)) ||
  (value.kind.case === "drag" && hasUnknownDragPreview(value.kind.value)) ||
  (value.kind.case === "ping" && hasUnknownPing(value.kind.value)) ||
  (value.kind.case === "mark" && hasUnknownMark(value.kind.value)) ||
  (value.kind.case === "hold" && hasUnknownHold(value.kind.value)) ||
  (value.kind.case === "question" && hasUnknownQuestion(value.kind.value)) ||
  (value.kind.case === "newPass" && hasUnknownNewPass(value.kind.value));

/** Whether a oneof or an enum in here has a value that this schema does not have. It does not look into Edit. */
export const hasUnknownKindClientMessage = (value: ClientMessage): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "drag" && hasUnknownKindDragPreview(value.kind.value));

export const hasUnknownWelcome = (value: Welcome): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownSender(value.you);

export const hasUnknownPeerDrag = (value: PeerDrag): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownSender(value.sender) ||
  hasUnknownDragPreview(value.drag);

export const hasUnknownKindPeerDrag = (value: PeerDrag): boolean =>
  hasUnknownKindDragPreview(value.drag);

export const hasUnknownDragsOver = (value: DragsOver): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownEntryPart = (value: EntryPart): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownReconnect = (value: Reconnect): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownReconnectReason(value.reason);

export const hasUnknownKindReconnect = (value: Reconnect): boolean =>
  !isKnownReconnectReason(value.reason);

export const hasUnknownHoldGranted = (value: HoldGranted): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownPassWanted = (value: PassWanted): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownRights = (value: Rights): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownRefusedHeld = (value: RefusedHeld): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.held.some(hasUnknownHeld);

export const hasUnknownHeld = (value: Held): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  hasUnknownSender(value.holder);

export const hasUnknownPong = (value: Pong): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownLater = (value: Later): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownLaterReason(value.reason);

export const hasUnknownKindLater = (value: Later): boolean =>
  !isKnownLaterReason(value.reason);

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
  (value.kind.case === "pong" && hasUnknownPong(value.kind.value)) ||
  (value.kind.case === "later" && hasUnknownLater(value.kind.value)) ||
  (value.kind.case === "part" && hasUnknownEntryPart(value.kind.value)) ||
  (value.kind.case === "dragsOver" && hasUnknownDragsOver(value.kind.value)) ||
  (value.kind.case === "mark" && hasUnknownMark(value.kind.value)) ||
  (value.kind.case === "holdGranted" && hasUnknownHoldGranted(value.kind.value)) ||
  (value.kind.case === "refusedHeld" && hasUnknownRefusedHeld(value.kind.value)) ||
  (value.kind.case === "found" && hasUnknownFound(value.kind.value)) ||
  (value.kind.case === "passWanted" && hasUnknownPassWanted(value.kind.value)) ||
  (value.kind.case === "rights" && hasUnknownRights(value.kind.value));

/** Whether a oneof or an enum in here has a value that this schema does not have. */
export const hasUnknownKindServerMessage = (value: ServerMessage): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "answer" && hasUnknownKindAnswer(value.kind.value)) ||
  (value.kind.case === "reconnect" && hasUnknownKindReconnect(value.kind.value)) ||
  (value.kind.case === "drag" && hasUnknownKindPeerDrag(value.kind.value)) ||
  (value.kind.case === "later" && hasUnknownKindLater(value.kind.value)) ||
  (value.kind.case === "found" && hasUnknownKindFound(value.kind.value));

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
  (value.kind.case === "edit" ? itemsInSavedEdit(value.kind.value) : 0) +
  (value.kind.case === "undo" ? itemsInUndo(value.kind.value) : 0);

export const itemsInSavedEdit = (value: SavedEdit): number =>
  total(value.changes, itemsInStoredChange);

export const itemsInUndoneObject = (value: UndoneObject): number =>
  value.back.length +
  value.keptFields.length;

export const itemsInReturned = (value: Returned): number =>
  itemsInCanvasObject(value.object);

export const itemsInUndo = (value: Undo): number =>
  total(value.objects, itemsInUndoneObject) +
  total(value.returned, itemsInReturned);

export const itemsInEntries = (value: Entries): number =>
  value.entries.length;

export const itemsInSnapshotObject = (value: SnapshotObject): number =>
  value.fields.length;

export const itemsInSnapshotClient = (value: SnapshotClient): number =>
  value.saved.length;

export const itemsInEarlierAncestors = (value: EarlierAncestors): number =>
  value.ancestors.length;

export const itemsInEarlier = (value: Earlier): number =>
  (value.kind.case === "object" ? itemsInCanvasObject(value.kind.value) : 0) +
  (value.kind.case === "ancestors" ? itemsInEarlierAncestors(value.kind.value) : 0);

export const itemsInSnapshotRun = (value: SnapshotRun): number =>
  total(value.earlier, itemsInEarlier);

export const itemsInSnapshotPart = (value: SnapshotPart): number =>
  value.writers.length +
  total(value.objects, itemsInSnapshotObject) +
  value.deletedIds.length +
  total(value.clients, itemsInSnapshotClient) +
  total(value.runs, itemsInSnapshotRun) +
  value.lastStops.length +
  value.accessEnds.length;

export const itemsInDragPreview = (value: DragPreview): number =>
  value.fields.length;

export const itemsInHold = (value: Hold): number =>
  value.objectIds.length;

export const itemsInClientMessage = (value: ClientMessage): number =>
  (value.kind.case === "edit" ? itemsInEdit(value.kind.value) : 0) +
  (value.kind.case === "drag" ? itemsInDragPreview(value.kind.value) : 0) +
  (value.kind.case === "hold" ? itemsInHold(value.kind.value) : 0);

export const itemsInPeerDrag = (value: PeerDrag): number =>
  itemsInDragPreview(value.drag);

export const itemsInRefusedHeld = (value: RefusedHeld): number =>
  value.held.length;

export const itemsInServerMessage = (value: ServerMessage): number =>
  (value.kind.case === "entries" ? itemsInEntries(value.kind.value) : 0) +
  (value.kind.case === "drag" ? itemsInPeerDrag(value.kind.value) : 0) +
  (value.kind.case === "refusedHeld" ? itemsInRefusedHeld(value.kind.value) : 0);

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

export const encodeSnapshotPart = (value: SnapshotPart): Encoded =>
  encode(value, 262144, "SnapshotPart", writeSnapshotPart);

export const decodeSnapshotPart = (data: Uint8Array): Decoded<SnapshotPart> =>
  decode(data, 262144, readSnapshotPart);

export const encodeClientMessage = (value: ClientMessage): Encoded =>
  encode(value, 1052672, "ClientMessage", writeClientMessage);

export const decodeClientMessage = (data: Uint8Array): Decoded<ClientMessage> =>
  decode(data, 1052672, readClientMessage);

export const encodeServerMessage = (value: ServerMessage): Encoded =>
  encode(value, 16777216, "ServerMessage", writeServerMessage);

export const decodeServerMessage = (data: Uint8Array): Decoded<ServerMessage> =>
  decode(data, 16777216, readServerMessage);
