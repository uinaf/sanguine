// Generated from proto/v1/sanguine.proto by tools/schema. Do not edit.

import {
  base64,
  readAnyBytes,
  readJson,
  writeJson,
  type Json,
  type JsonReader,
  type ReadJson,
  type WrittenJson,
} from "../ts/json.ts";
import * as v1 from "./v1.ts";

export type {
  Json,
  JsonRefusal,
  JsonRefusalReason,
  ReadJson,
  WrittenJson,
} from "../ts/json.ts";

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

/** Who acted. The core makes it from the sender and the run of an edit. Two are the same only if every part is equal. */
export interface AuthorJson {
  /** The person, or the agent itself. */
  readonly id: string;
  /** Absent for a person who works by hand. */
  readonly agent?: AgentJson;
  readonly unknown?: string;
}

export interface AgentJson {
  /** The position of the entry that started it. */
  readonly run: number;
  /** The person who is responsible for the agent. */
  readonly personId: string;
  readonly unknown?: string;
}

/** Who is connected. The server sets it. The run of an agent is not here, because an edit names it. */
export interface SenderJson {
  readonly id: string;
  /** Absent for a person who works by hand. */
  readonly agent?: SenderAgentJson;
  readonly unknown?: string;
}

export interface SenderAgentJson {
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

/** SetField, Delete, SetPoint, SetOrder and Move name the type that their writer means. The core refuses the edit when the object has another one. No entry has it. */
export interface SetFieldJson {
  readonly objectId: string;
  readonly field: FieldJson;
  readonly type: string;
  readonly unknown?: string;
}

export interface DeleteJson {
  readonly objectId: string;
  readonly from: FromJson;
  readonly type: string;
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
  readonly type: string;
  readonly unknown?: string;
}

export interface SetOrderJson {
  readonly objectId: string;
  readonly from: FromJson;
  readonly order: string;
  readonly type: string;
  readonly unknown?: string;
}

/** Into another parent. Inside one parent, a client sends SetPoint or SetOrder. */
export interface MoveJson {
  readonly objectId: string;
  readonly from?: FromJson;
  readonly place: PlaceJson;
  readonly point: PointJson;
  readonly type: string;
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
  /** Only for an agent, and not for a create: the head of the confirmed state in which the agent saw the object (E15). 0 when it has seen nothing. */
  readonly seenUpTo: number;
  readonly unknown?: string;
}

/** It begins a piece of work of an agent. The position of its entry is the number of the run. */
export interface StartRunJson {
  /** People choose by it which run to undo. */
  readonly name: string;
  /** How many objects the agent plans to change. 0 when it does not know. */
  readonly plannedObjects: number;
  readonly unknown?: string;
}

export interface EndRunJson {
  readonly run: number;
  /** 1 finished, 2 stopped, 3 failed. */
  readonly reason: number;
  readonly unknown?: string;
}

export interface UndoRunJson {
  readonly run: number;
  readonly unknown?: string;
}

export type RunRequestKindJson =
  | { readonly case: "startRun"; readonly value: StartRunJson }
  | { readonly case: "endRun"; readonly value: EndRunJson }
  | { readonly case: "undoRun"; readonly value: UndoRunJson }
  | { readonly case: "unknown" };

export interface RunRequestJson {
  /** No case means a request that this peer does not know. The edit is refused with unknown_kind. */
  readonly kind: RunRequestKindJson;
  readonly unknown?: string;
}

/** It has changes, or one request about a run, and never both. Saved as a whole or refused as a whole. The core refuses it with unknown_kind if has_unknown finds anything in it.  Its items are its changes and the fields of the objects that it creates. By the size formula in model/SPEC.md, an edit with more changes or items than the limits here has an entry above max_size, and an object with more fields is above its own limit, so neither could ever be saved. The client's own codec refuses to write it. The client then tells the person that the change is too large and never adds it to the open edits. */
export interface EditJson {
  readonly clientId: string;
  /** Each client counts from 1. */
  readonly number: number;
  /** SHA-256 of the bytes that the encoder writes for EditContent. The client computes it once and stores it with the edit. The server computes it again, and closes the connection when it differs. */
  readonly digest: string;
  readonly changes: readonly ChangeJson[];
  /** The run in which the sender acts. 0 for a person, and for a start. */
  readonly run: number;
  /** Absent in an edit with changes. */
  readonly request?: RunRequestJson;
  /** The history of every position in the edit: each seen_up_to, the run in which it acts, and the run that it ends or undoes (E11, E15). Empty when it has none of them. The server takes an empty one for an unknown history. */
  readonly countsIn: string;
  /** The history in which the edit was made, and the last position that the page had then, 0 on an empty canvas. The position and the random bytes together name the edit for ever (E2). */
  readonly madeIn: string;
  readonly madeAt: number;
  readonly random: string;
  readonly unknown?: string;
}

/** What the digest of an edit covers: everything but the client id and the number, because these can change when the same edit is sent again. It is never sent. */
export interface EditContentJson {
  readonly changes: readonly ChangeJson[];
  /** The history in which the edit was made, and the last position that the page had then, 0 on an empty canvas. The position and the random bytes together name the edit for ever (E2). */
  readonly madeIn: string;
  readonly madeAt: number;
  readonly random: string;
  /** The run in which the sender acts. 0 for a person, and for a start. */
  readonly run: number;
  /** Absent in an edit with changes. */
  readonly request?: RunRequestJson;
  /** As in Edit. It is not the history in which the edit was made. */
  readonly countsIn: string;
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
  | { readonly case: "runStarted"; readonly value: RunStartedJson }
  | { readonly case: "runEnded"; readonly value: RunEndedJson }
  | { readonly case: "undo"; readonly value: UndoJson }
  | { readonly case: "accessEnded"; readonly value: AccessEndedJson }
  | { readonly case: "clientsForgotten"; readonly value: ClientsForgottenJson }
  | { readonly case: "unknown" };

/** One line of the log. Entries carries its position. An unknown field in it has no meaning for this format, so the reader does not keep it. An unknown kind of entry, change or value is BAD_ENTRY, and has_unknown_kind finds it.  Reading an entry takes at most three times its bytes and 1.5 KiB for each item, so any entry takes less than 44 MiB. Only an undo comes near max_bytes and max_items. model/SPEC.md says how the server keeps each run small enough for them. */
export interface EntryJson {
  /** Version of the meaning of an entry. Always field 1. Every change that an older reader would misunderstand raises it. This file is 7. */
  readonly format: number;
  /** Everybody whom this entry names, each once, in the order of the first use. The first one made it. An AccessEnded and a ClientsForgotten have none. */
  readonly writers: readonly AuthorJson[];
  /** Milliseconds since 1970 in UTC. The host never gives an older time than in the entry before. The core does not check that and takes an older one. Only the position gives the order. */
  readonly savedAt: number;
  /** No case means a kind that this peer does not know. It must not apply the entry. */
  readonly kind: EntryKindJson;
  readonly unknown?: string;
}

/** In the four kinds that an edit makes, 5 is the oldest edit about which this client may still ask, from this entry on. It is never above the number of the entry, and never below the one in an earlier entry of the same client. 6 is kept for random bytes (#39). */
export interface SavedEditJson {
  readonly clientId: string;
  readonly number: number;
  readonly digest: string;
  readonly changes: readonly StoredChangeJson[];
  readonly oldestOpenEdit: number;
  readonly unknown?: string;
}

/** Its position is the number of the run, also in its first writer. */
export interface RunStartedJson {
  readonly clientId: string;
  readonly number: number;
  readonly digest: string;
  readonly name: string;
  readonly oldestOpenEdit: number;
  readonly plannedObjects: number;
  readonly unknown?: string;
}

export interface RunEndedJson {
  readonly clientId: string;
  readonly number: number;
  readonly digest: string;
  readonly run: number;
  readonly oldestOpenEdit: number;
  /** 1 finished, 2 stopped, 3 failed. */
  readonly reason: number;
  readonly unknown?: string;
}

/** An undo says what comes back, and not what it takes away. Entries of the run have the rest. */
export interface FieldBackJson {
  readonly name: string;
  /** Absent when the field was not there before the run. Then it goes away. */
  readonly value?: ValueJson;
  /** 0 without an earlier value. */
  readonly writer: number;
  readonly unknown?: string;
}

/** A field that stays as it is. */
export interface KeptJson {
  readonly field: string;
  /** 1 changed, 2 deleted, 3 held, 4 inUse, 5 blocked, 6 objectFull. */
  readonly reason: number;
  /** Who wrote what stays. 0 when the undo has no room for another writer. */
  readonly writer: number;
  readonly unknown?: string;
}

/** Only the fields are lists. Everything else in a line costs no item, so a run can move 10,000 objects. It is flat, because each message in it would take memory in each of 20,400 lines. */
export interface UndoneObjectJson {
  readonly objectId: string;
  readonly back: readonly FieldBackJson[];
  readonly keptFields: readonly KeptJson[];
  /** The place that comes back. Or the reason why it stays. Neither when the run did not write it. Both when it comes back only as far as an earlier move of the run, because somebody else wrote the point. */
  readonly place?: PlaceJson;
  /** 0 unspecified, 1 changed, 2 deleted, 3 held, 4 inUse, 5 blocked, 6 objectFull. */
  readonly placeStays: number;
  /** Who wrote the place that the object has after this undo. 0 as in Kept, and with neither of the two. */
  readonly placeWriter: number;
  /** The same for the point. */
  readonly point?: PointJson;
  /** 0 unspecified, 1 changed, 2 deleted, 3 held, 4 inUse, 5 blocked, 6 objectFull. */
  readonly pointStays: number;
  readonly pointWriter: number;
  /** The run made the object and it stays, or somebody else has deleted it. Then nothing else in the line says that something stays. A deleted object has no writer. 0 unspecified, 1 changed, 2 deleted, 3 held, 4 inUse, 5 blocked, 6 objectFull. */
  readonly objectStays: number;
  readonly objectWriter: number;
  /** The run had made it, and it goes. The line has nothing else. */
  readonly removed: boolean;
  readonly unknown?: string;
}

/** An object that the run had deleted, as it is now. */
export interface ReturnedJson {
  readonly object: CanvasObjectJson;
  /** It lies in another parent than before, because its own is gone, held or full. */
  readonly elsewhere: boolean;
  /** Its point was cut at the bound. */
  readonly clamped: boolean;
  readonly unknown?: string;
}

/** It puts back what one run did and ends the run. A reader applies all lines at once, and checks the tree after the last one. */
export interface UndoJson {
  readonly clientId: string;
  readonly number: number;
  readonly digest: string;
  readonly run: number;
  readonly oldestOpenEdit: number;
  /** Every object that the run touched, sorted by the bytes of the ids. One that comes back is here only when something of it stays. */
  readonly objects: readonly UndoneObjectJson[];
  /** Sorted in the same way. */
  readonly returned: readonly ReturnedJson[];
  readonly unknown?: string;
}

/** Every pass of this person that was signed before this entry is over, also those of their agents (S16). No edit makes it. The backend of the app asks for it. */
export interface AccessEndedJson {
  readonly personId: string;
  /** It also ends every open run that works for this person. True for a removal, and false when somebody only gets other permissions. */
  readonly endsRuns: boolean;
  /** Random bytes of the caller, so that a request that comes again is found in the log (S2). */
  readonly requestId: string;
  /** Who did it, as the backend says. It can be empty. */
  readonly by: string;
  readonly unknown?: string;
}

/** Every client whose newest saved edit is at this position or before it counts as a new one (E10). No edit makes it. */
export interface ClientsForgottenJson {
  readonly upTo: number;
  readonly unknown?: string;
}

/** Entries in order. The first one has position after + 1, and there are no gaps. Positions are not sent, so whoever packs rows of the journal must check first that they are consecutive. */
export interface EntriesJson {
  readonly after: number;
  /** Each item is an encoded Entry, so that a host can store and send it without reading it. */
  readonly entries: readonly string[];
  readonly unknown?: string;
}

export interface SnapshotFieldJson {
  readonly name: string;
  readonly value: ValueJson;
  /** As in StoredField. */
  readonly writer: number;
  /** The entry that last wrote it. */
  readonly position: number;
  readonly unknown?: string;
}

export interface SnapshotObjectJson {
  readonly id: string;
  readonly type: string;
  readonly fields: readonly SnapshotFieldJson[];
  /** The last undo that took a field of this object away, or 0. */
  readonly gonePosition: number;
  readonly place: PlaceJson;
  readonly placeWriter: number;
  /** The entry that last wrote it. */
  readonly placePosition: number;
  readonly point: PointJson;
  readonly pointWriter: number;
  readonly pointPosition: number;
  readonly unknown?: string;
}

export interface SavedNumberJson {
  readonly number: number;
  readonly digest: string;
  readonly position: number;
  readonly unknown?: string;
}

/** Only a client with a saved edit. A refusal is in no entry, so it is not here either. */
export interface SnapshotClientJson {
  readonly clientId: string;
  readonly floor: number;
  readonly saved: readonly SavedNumberJson[];
  /** The time in the entry of its newest saved edit. The same in each piece of the client. E10 forgets a client by it. */
  readonly lastSavedAt: number;
  readonly unknown?: string;
}

export interface EarlierFieldJson {
  readonly name: string;
  /** Absent when the field was not there before the run. */
  readonly value?: ValueJson;
  /** As in StoredField. 0 without an earlier value. */
  readonly writer: number;
  readonly unknown?: string;
}

/** Where the object goes when the run is still the writer of its place and of its point. */
export interface EarlierMoveJson {
  readonly place: PlaceJson;
  /** The run itself, when only the point comes back from somebody else. The same the other way round. */
  readonly placeWriter: number;
  readonly point: PointJson;
  readonly pointWriter: number;
  /** The newest move of the run: its entry, and its place among the changes there, from 0 on. */
  readonly movedAt: number;
  readonly movedChange: number;
  readonly unknown?: string;
}

/** The key that the object had in the parent where it lies. Empty and 0 when only a move of the run has written the place, and that move can no longer go back. */
export interface EarlierOrderJson {
  readonly order: string;
  readonly writer: number;
  readonly unknown?: string;
}

/** The same for the point. */
export interface EarlierPointJson {
  readonly point?: PointJson;
  readonly writer: number;
  readonly unknown?: string;
}

/** The run made the object. */
export interface MadeJson {
  readonly unknown?: string;
}

/** What was above an object when the run deleted it, the parent first. It is not in one message with the object, because both together can be larger than a part. */
export interface EarlierAncestorsJson {
  readonly ancestors: readonly AncestorJson[];
  /** The entry that deleted it, and the place of the change there, from 0 on. */
  readonly deletedAt: number;
  readonly deletedChange: number;
  readonly unknown?: string;
}

export type EarlierKindJson =
  | { readonly case: "made"; readonly value: MadeJson }
  /** The run deleted the object. This is how it was then, and ancestors comes with it. */
  | { readonly case: "object"; readonly value: CanvasObjectJson }
  | { readonly case: "ancestors"; readonly value: EarlierAncestorsJson }
  /** Either move, or order and point. */
  | { readonly case: "move"; readonly value: EarlierMoveJson }
  | { readonly case: "order"; readonly value: EarlierOrderJson }
  | { readonly case: "point"; readonly value: EarlierPointJson }
  | { readonly case: "field"; readonly value: EarlierFieldJson }
  | { readonly case: "unknown" };

/** One thing that an undo has to know about an object. */
export interface EarlierJson {
  readonly objectId: string;
  readonly kind: EarlierKindJson;
  readonly unknown?: string;
}

/** The number of the run is in its author. */
export interface SnapshotRunJson {
  /** As in StoredField. */
  readonly author: number;
  /** 1 open, 2 ended, 3 undone. */
  readonly stage: number;
  /** The entry that ended or undid it, the newest one of them. 0 for an open run. Several runs can have the same one, because an AccessEnded ends all runs of a person. */
  readonly closedAt: number;
  /** Its earlier values are gone, so it can no longer be undone. */
  readonly tooOld: boolean;
  /** Sorted by the object id, then by the number of the kind, then by the name of the field. None for a run that is undone or too old. */
  readonly earlier: readonly EarlierJson[];
  /** How large its undo can become, as model/SPEC.md counts it. The same in each piece of the run. */
  readonly undoSize: number;
  readonly undoItems: number;
  readonly unknown?: string;
}

/** The newest entry that stopped this agent for this person (S13). */
export interface LastStopJson {
  readonly agentId: string;
  readonly personId: string;
  readonly position: number;
  readonly unknown?: string;
}

/** The newest AccessEnded of this person (S16). */
export interface AccessEndJson {
  readonly personId: string;
  readonly position: number;
  readonly unknown?: string;
}

/** One part of a snapshot. It is stored as it is, and the host never reads it. The objects come first, then the deleted ids, the clients, the runs, the last Stops and the ends of access, each in the order of model/SPEC.md. An object is never cut. A client or a run that does not fit comes again as the first of its kind in the next part, with what follows.  Any object fits alone with its writers. An item takes at least 3 bytes, so max_bytes is reached before any max_count of 1000000. */
export interface SnapshotPartJson {
  /** Version of the meaning of a snapshot. Always field 1. This file is 3. It has nothing to do with the format of an entry. */
  readonly format: number;
  /** The head of the copy. The same in all parts. */
  readonly position: number;
  /** The first part is 0. */
  readonly number: number;
  /** Another part follows. */
  readonly more: boolean;
  /** Everybody whom this part names, each once, in the order of the first use. */
  readonly writers: readonly AuthorJson[];
  readonly objects: readonly SnapshotObjectJson[];
  readonly deletedIds: readonly string[];
  readonly clients: readonly SnapshotClientJson[];
  readonly runs: readonly SnapshotRunJson[];
  /** The highest run whose record is gone, or 0. The same in all parts. */
  readonly forgottenRun: number;
  /** Without these two, an old pass could count again. */
  readonly lastStops: readonly LastStopJson[];
  readonly accessEnds: readonly AccessEndJson[];
  readonly unknown?: string;
}

export interface SavedJson {
  readonly position: number;
  readonly unknown?: string;
}

/** The number is below the client's floor, so its first answer is gone. The server has looked into the log: up to this position it does not have the edit. The core does not look, and says 0. */
export interface ForgottenJson {
  readonly upTo: number;
  readonly unknown?: string;
}

/** The edit can be in a part of the log that is deleted, or from a history that the server does not know. */
export interface CannotTellJson {
  readonly unknown?: string;
}

export interface RefusedJson {
  /** 1 numberReused, 2 noChanges, 3 canvasFull, 4 objectDeleted, 5 objectExists, 6 objectMissing, 7 fieldTwice, 8 objectTooLarge, 9 editTooLarge, 10 unavailable, 11 tooLarge, 12 trapped, 13 unknownKind, 14 runEnded, 15 runMissing, 16 fieldsOnly, 17 changed, 18 held, 19 otherContent, 20 placeAboveHead, 21 notAllowed, 22 startNeedsNewPass, 23 moved, 24 parentDeleted, 25 parentMissing, 26 wouldLoop, 27 tooDeep, 28 hasChildren, 29 runFull, 30 runTooOld, 31 wrongType. */
  readonly reason: number;
  readonly unknown?: string;
}

/** The run was undone before, by the entry at this position. */
export interface UndoneJson {
  readonly position: number;
  readonly unknown?: string;
}

export type AnswerOutcomeJson =
  | { readonly case: "saved"; readonly value: SavedJson }
  | { readonly case: "refused"; readonly value: RefusedJson }
  | { readonly case: "forgotten"; readonly value: ForgottenJson }
  | { readonly case: "undone"; readonly value: UndoneJson }
  | { readonly case: "cannotTell"; readonly value: CannotTellJson }
  | { readonly case: "unknown" };

export interface AnswerJson {
  readonly clientId: string;
  readonly editNumber: number;
  readonly outcome: AnswerOutcomeJson;
  readonly unknown?: string;
}

/** Asks if an edit was saved, and does not send it (E12). It takes a place as an edit does (W4). */
export interface QuestionJson {
  /** The number that the edit has now. The answer has it again, so that a late one counts no more. */
  readonly editNumber: number;
  readonly digest: string;
  /** As in Edit. */
  readonly madeIn: string;
  readonly madeAt: number;
  readonly random: string;
  readonly unknown?: string;
}

export interface NotInLogJson {
  readonly upTo: number;
  readonly unknown?: string;
}

export type FoundOutcomeJson =
  | { readonly case: "saved"; readonly value: SavedJson }
  | { readonly case: "notInLog"; readonly value: NotInLogJson }
  | { readonly case: "cannotTell"; readonly value: CannotTellJson }
  /** Only for OTHER_CONTENT. */
  | { readonly case: "refused"; readonly value: RefusedJson }
  | { readonly case: "unknown" };

export interface FoundJson {
  readonly editNumber: number;
  readonly random: string;
  readonly outcome: FoundOutcomeJson;
  readonly unknown?: string;
}

export interface HelloJson {
  /** The protocol that the client speaks. This file is 9. */
  readonly protocol: number;
  /** Empty on a first visit. The server then gives one out. */
  readonly clientId: string;
  /** Empty when the client has no entries yet. */
  readonly historyId: string;
  /** Last entry that the client has. */
  readonly position: number;
  /** Random bytes that a page makes when it opens and never stores. By them the server tells a page that connects again from another page with the same client id (E7). It has 16 bytes. A page with protocol 4 or older sends none, and the server must still read its message to tell it that it is too old. */
  readonly page: string;
  /** The signed pass (S10). A server takes an empty one only when its host says who is on the connection, and never because the page left it out. */
  readonly pass: string;
  readonly unknown?: string;
}

/** A pass for the same person and agent, on the connection that is open (S10). It takes the place of the old one, also when it allows less. One that is not good ends the connection with PASS_NEEDED. */
export interface NewPassJson {
  readonly pass: string;
  readonly unknown?: string;
}

/** What a drag shows before it is an edit. It is never stored. */
export interface DragPreviewJson {
  readonly objectId: string;
  /** Empty when the drag is over. */
  readonly fields: readonly FieldJson[];
  /** The number that the next edit of this page gets. The entry of an edit of this page with this number or a higher one ends the drag of each object that it changes. An older entry does not. */
  readonly nextEdit: number;
  readonly unknown?: string;
}

/** Eight random bytes that the server puts into the stream of one connection. The page sends them back when it has read everything before them. So nobody can confirm what did not come. Each connection gets bytes of its own. */
export interface MarkJson {
  readonly bytes: string;
  readonly unknown?: string;
}

/** An edit had no answer for a while, perhaps because its packet was lost. TCP notices that late when nothing follows the packet, so the client sends this after it. The server answers with Pong as soon as it reads this, and does not wait for an edit that is still being stored. */
export interface PingJson {
  readonly unknown?: string;
}

/** Somebody has objects in the hand, so no agent and no undo may change them (H1 to H12). Nothing says that a hold is refused: without an answer it is not granted yet. */
export interface HoldJson {
  /** Each grab has a higher number than the one before it on this connection. The same number again renews the hold on the same objects. */
  readonly grab: number;
  /** The server grants all or none. Empty when the grab is over. */
  readonly objectIds: readonly string[];
  /** It releases everything that this grab holds. */
  readonly over: boolean;
  readonly unknown?: string;
}

export type ClientMessageKindJson =
  | { readonly case: "hello"; readonly value: HelloJson }
  | { readonly case: "edit"; readonly value: EditJson }
  | { readonly case: "drag"; readonly value: DragPreviewJson }
  | { readonly case: "ping"; readonly value: PingJson }
  | { readonly case: "mark"; readonly value: MarkJson }
  | { readonly case: "hold"; readonly value: HoldJson }
  | { readonly case: "question"; readonly value: QuestionJson }
  | { readonly case: "newPass"; readonly value: NewPassJson }
  | { readonly case: "unknown" };

export interface ClientMessageJson {
  /** The lowest number without an answer, or the next number when all have one. */
  readonly oldestOpenEdit: number;
  readonly kind: ClientMessageKindJson;
  readonly unknown?: string;
}

export interface WelcomeJson {
  readonly you: SenderJson;
  readonly clientId: string;
  readonly historyId: string;
  /** Newest confirmed entry. The client is live once it has it. */
  readonly position: number;
  /** The newest saved entry while the canvas can only be read (R4), and 0 otherwise. The server cannot read all of them, so a client below it shows an older state. */
  readonly unreadUpTo: number;
  readonly unknown?: string;
}

export interface PeerDragJson {
  readonly sender: SenderJson;
  readonly clientId: string;
  readonly drag: DragPreviewJson;
  readonly unknown?: string;
}

/** Every drag that this page shows is over. The ones that go on come again with their next place. */
export interface DragsOverJson {
  readonly unknown?: string;
}

/** A piece of one entry that is too large for one message. The pieces come in order, and no other entry comes between them. After a new connection the entry begins again. */
export interface EntryPartJson {
  readonly position: number;
  /** Where this piece begins in the entry. */
  readonly offset: number;
  /** The size of the whole entry. */
  readonly size: number;
  readonly bytes: string;
  readonly unknown?: string;
}

export interface ReconnectJson {
  /** 1 steppedDown, 2 tooSlow, 3 pageTooOld, 4 serverTooOld, 5 full, 6 passNeeded. */
  readonly reason: number;
  readonly unknown?: string;
}

export interface HoldGrantedJson {
  readonly grab: number;
  /** Counted from when the client asked, and not from when this arrives. */
  readonly lifeMs: number;
  readonly unknown?: string;
}

/** The pass ends soon: one minute before its end, or after half of a shorter one. The page asks its app for a new one and sends it as NewPass. The server says it once for each pass. */
export interface PassWantedJson {
  readonly unknown?: string;
}

/** What the pass of this connection allows. It comes after Welcome, and after each NewPass that the server took. The page shows its buttons by it. What is not there is not allowed. */
export interface RightsJson {
  readonly canView: boolean;
  readonly canComment: boolean;
  readonly canSuggest: boolean;
  readonly canEdit: boolean;
  readonly canApprove: boolean;
  readonly canExport: boolean;
  readonly canAdmin: boolean;
  readonly unknown?: string;
}

/** Somebody holds objects of an agent's edit, so the edit is refused (H9). It is the whole refusal: the room sends either this or an Answer with REFUSAL_REASON_HELD, and never both for one edit on one connection. The Answer comes when nobody knows the holds any more, for example after a reconnect. The client does the same for both, and shows no list then. The core does not know who holds something, so this is no field of Refused. */
export interface RefusedHeldJson {
  readonly clientId: string;
  readonly editNumber: number;
  /** The first 8 of them. */
  readonly held: readonly HeldJson[];
  readonly unknown?: string;
}

export interface HeldJson {
  readonly objectId: string;
  readonly holder: SenderJson;
  /** The hold ends after this time, unless its page renews it before. */
  readonly leftMs: number;
  readonly unknown?: string;
}

/** The answer to Ping. It says nothing about any edit. */
export interface PongJson {
  readonly unknown?: string;
}

/** The server has the edits of this client up to this number, and they wait. It says so again while they wait. So the client neither hangs up nor sends them again. */
export interface LaterJson {
  readonly editNumber: number;
  /** 0 unspecified, 1 tooFast, 2 quiet, 3 readOnly, 4 storageFull. */
  readonly reason: number;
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
  | { readonly case: "later"; readonly value: LaterJson }
  | { readonly case: "part"; readonly value: EntryPartJson }
  | { readonly case: "dragsOver"; readonly value: DragsOverJson }
  | { readonly case: "mark"; readonly value: MarkJson }
  | { readonly case: "holdGranted"; readonly value: HoldGrantedJson }
  | { readonly case: "refusedHeld"; readonly value: RefusedHeldJson }
  | { readonly case: "found"; readonly value: FoundJson }
  | { readonly case: "passWanted"; readonly value: PassWantedJson }
  | { readonly case: "rights"; readonly value: RightsJson }
  | { readonly case: "unknown" };

export interface ServerMessageJson {
  readonly kind: ServerMessageKindJson;
  readonly unknown?: string;
}

const readNothing = (r: JsonReader, json: Json): v1.Nothing => {
  const from = r.fields(json);

  r.only(from, "unknown");

  return {
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readValueKind = (r: JsonReader, json: Json): v1.ValueKind => {
  const from = r.fields(json);

  switch (from.get("case")) {
    case "nothing":
      r.only(from, "case", "value");

      return { case: "nothing", value: r.inside(from, "value", readNothing) };
    case "flag":
      r.only(from, "case", "value");

      return { case: "flag", value: r.inside(from, "value", (r, json) => r.flag(json)) };
    case "whole":
      r.only(from, "case", "value");

      return { case: "whole", value: r.inside(from, "value", (r, json) => r.whole(json, -9007199254740991, 9007199254740991)) };
    case "text":
      r.only(from, "case", "value");

      return { case: "text", value: r.inside(from, "value", (r, json) => r.text(json, 0, 65536)) };
    case "data":
      r.only(from, "case", "value");

      return { case: "data", value: r.inside(from, "value", (r, json) => r.bytes(json, 0, 65536)) };
    case "unknown":
      r.only(from, "case");

      return { case: "unknown" };
    default:
      return r.stop(from.has("case") ? "unknown_case" : "missing", "case");
  }
};

const readValue = (r: JsonReader, json: Json): v1.Value => {
  const from = r.fields(json);

  r.only(from, "kind", "unknown");

  return {
    kind: r.inside(from, "kind", readValueKind),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readAuthor = (r: JsonReader, json: Json): v1.Author => {
  const from = r.fields(json);

  r.only(from, "id", "agent", "unknown");

  return {
    id: r.inside(from, "id", (r, json) => r.text(json, 1, 64)),
    agent: r.maybe(from, "agent", readAgent),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readAgent = (r: JsonReader, json: Json): v1.Agent => {
  const from = r.fields(json);

  r.only(from, "run", "personId", "unknown");

  return {
    run: r.inside(from, "run", (r, json) => r.whole(json, 1, 9007199254740991)),
    personId: r.inside(from, "personId", (r, json) => r.text(json, 1, 64)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readSender = (r: JsonReader, json: Json): v1.Sender => {
  const from = r.fields(json);

  r.only(from, "id", "agent", "unknown");

  return {
    id: r.inside(from, "id", (r, json) => r.text(json, 1, 64)),
    agent: r.maybe(from, "agent", readSenderAgent),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readSenderAgent = (r: JsonReader, json: Json): v1.SenderAgent => {
  const from = r.fields(json);

  r.only(from, "personId", "unknown");

  return {
    personId: r.inside(from, "personId", (r, json) => r.text(json, 1, 64)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readField = (r: JsonReader, json: Json): v1.Field => {
  const from = r.fields(json);

  r.only(from, "name", "value", "unknown");

  return {
    name: r.inside(from, "name", (r, json) => r.text(json, 1, 64)),
    value: r.inside(from, "value", readValue),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readStoredField = (r: JsonReader, json: Json): v1.StoredField => {
  const from = r.fields(json);

  r.only(from, "name", "value", "writer", "unknown");

  return {
    name: r.inside(from, "name", (r, json) => r.text(json, 1, 64)),
    value: r.inside(from, "value", readValue),
    writer: r.inside(from, "writer", (r, json) => r.whole(json, 1, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readPlace = (r: JsonReader, json: Json): v1.Place => {
  const from = r.fields(json);

  r.only(from, "parentId", "order", "unknown");

  return {
    parentId: r.inside(from, "parentId", (r, json) => r.text(json, 0, 64)),
    order: r.inside(from, "order", (r, json) => r.bytes(json, 1, 64)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readPoint = (r: JsonReader, json: Json): v1.Point => {
  const from = r.fields(json);

  r.only(from, "x", "y", "unknown");

  return {
    x: r.inside(from, "x", (r, json) => r.whole(json, -140737488355327, 140737488355327)),
    y: r.inside(from, "y", (r, json) => r.whole(json, -140737488355327, 140737488355327)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readCanvasObject = (r: JsonReader, json: Json): v1.CanvasObject => {
  const from = r.fields(json);

  r.only(from, "id", "type", "fields", "place", "placeWriter", "point", "pointWriter", "unknown");

  return {
    id: r.inside(from, "id", (r, json) => r.text(json, 1, 64)),
    type: r.inside(from, "type", (r, json) => r.text(json, 1, 64)),
    fields: r.inside(from, "fields", (r, json) => r.list(json, 1014, readStoredField)),
    place: r.inside(from, "place", readPlace),
    placeWriter: r.inside(from, "placeWriter", (r, json) => r.whole(json, 1, 4294967295)),
    point: r.inside(from, "point", readPoint),
    pointWriter: r.inside(from, "pointWriter", (r, json) => r.whole(json, 1, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readCreate = (r: JsonReader, json: Json): v1.Create => {
  const from = r.fields(json);

  r.only(from, "objectId", "type", "fields", "place", "point", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    type: r.inside(from, "type", (r, json) => r.text(json, 1, 64)),
    fields: r.inside(from, "fields", (r, json) => r.list(json, 1014, readField)),
    place: r.inside(from, "place", readPlace),
    point: r.inside(from, "point", readPoint),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readSetField = (r: JsonReader, json: Json): v1.SetField => {
  const from = r.fields(json);

  r.only(from, "objectId", "field", "type", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    field: r.inside(from, "field", readField),
    type: r.inside(from, "type", (r, json) => r.text(json, 1, 64)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readDelete = (r: JsonReader, json: Json): v1.Delete => {
  const from = r.fields(json);

  r.only(from, "objectId", "from", "type", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    from: r.inside(from, "from", readFrom),
    type: r.inside(from, "type", (r, json) => r.text(json, 1, 64)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readFrom = (r: JsonReader, json: Json): v1.From => {
  const from = r.fields(json);

  r.only(from, "parentId", "unknown");

  return {
    parentId: r.inside(from, "parentId", (r, json) => r.text(json, 0, 64)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readSetPoint = (r: JsonReader, json: Json): v1.SetPoint => {
  const from = r.fields(json);

  r.only(from, "objectId", "from", "point", "type", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    from: r.inside(from, "from", readFrom),
    point: r.inside(from, "point", readPoint),
    type: r.inside(from, "type", (r, json) => r.text(json, 1, 64)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readSetOrder = (r: JsonReader, json: Json): v1.SetOrder => {
  const from = r.fields(json);

  r.only(from, "objectId", "from", "order", "type", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    from: r.inside(from, "from", readFrom),
    order: r.inside(from, "order", (r, json) => r.bytes(json, 1, 64)),
    type: r.inside(from, "type", (r, json) => r.text(json, 1, 64)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readMove = (r: JsonReader, json: Json): v1.Move => {
  const from = r.fields(json);

  r.only(from, "objectId", "from", "place", "point", "type", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    from: r.maybe(from, "from", readFrom),
    place: r.inside(from, "place", readPlace),
    point: r.inside(from, "point", readPoint),
    type: r.inside(from, "type", (r, json) => r.text(json, 1, 64)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readChangeKind = (r: JsonReader, json: Json): v1.ChangeKind => {
  const from = r.fields(json);

  switch (from.get("case")) {
    case "create":
      r.only(from, "case", "value");

      return { case: "create", value: r.inside(from, "value", readCreate) };
    case "setField":
      r.only(from, "case", "value");

      return { case: "setField", value: r.inside(from, "value", readSetField) };
    case "delete":
      r.only(from, "case", "value");

      return { case: "delete", value: r.inside(from, "value", readDelete) };
    case "move":
      r.only(from, "case", "value");

      return { case: "move", value: r.inside(from, "value", readMove) };
    case "setPoint":
      r.only(from, "case", "value");

      return { case: "setPoint", value: r.inside(from, "value", readSetPoint) };
    case "setOrder":
      r.only(from, "case", "value");

      return { case: "setOrder", value: r.inside(from, "value", readSetOrder) };
    case "unknown":
      r.only(from, "case");

      return { case: "unknown" };
    default:
      return r.stop(from.has("case") ? "unknown_case" : "missing", "case");
  }
};

const readChange = (r: JsonReader, json: Json): v1.Change => {
  const from = r.fields(json);

  r.only(from, "kind", "seenUpTo", "unknown");

  return {
    kind: r.inside(from, "kind", readChangeKind),
    seenUpTo: r.inside(from, "seenUpTo", (r, json) => r.whole(json, 0, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readStartRun = (r: JsonReader, json: Json): v1.StartRun => {
  const from = r.fields(json);

  r.only(from, "name", "plannedObjects", "unknown");

  return {
    name: r.inside(from, "name", (r, json) => r.text(json, 1, 128)),
    plannedObjects: r.inside(from, "plannedObjects", (r, json) => r.whole(json, 0, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readEndRun = (r: JsonReader, json: Json): v1.EndRun => {
  const from = r.fields(json);

  r.only(from, "run", "reason", "unknown");

  return {
    run: r.inside(from, "run", (r, json) => r.whole(json, 1, 9007199254740991)),
    reason: r.inside(from, "reason", (r, json) => r.whole(json, 1, 2147483647)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readUndoRun = (r: JsonReader, json: Json): v1.UndoRun => {
  const from = r.fields(json);

  r.only(from, "run", "unknown");

  return {
    run: r.inside(from, "run", (r, json) => r.whole(json, 1, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readRunRequestKind = (r: JsonReader, json: Json): v1.RunRequestKind => {
  const from = r.fields(json);

  switch (from.get("case")) {
    case "startRun":
      r.only(from, "case", "value");

      return { case: "startRun", value: r.inside(from, "value", readStartRun) };
    case "endRun":
      r.only(from, "case", "value");

      return { case: "endRun", value: r.inside(from, "value", readEndRun) };
    case "undoRun":
      r.only(from, "case", "value");

      return { case: "undoRun", value: r.inside(from, "value", readUndoRun) };
    case "unknown":
      r.only(from, "case");

      return { case: "unknown" };
    default:
      return r.stop(from.has("case") ? "unknown_case" : "missing", "case");
  }
};

const readRunRequest = (r: JsonReader, json: Json): v1.RunRequest => {
  const from = r.fields(json);

  r.only(from, "kind", "unknown");

  return {
    kind: r.inside(from, "kind", readRunRequestKind),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readEdit = (r: JsonReader, json: Json): v1.Edit => {
  const from = r.fields(json);

  r.only(from, "clientId", "number", "digest", "changes", "run", "request", "countsIn", "madeIn", "madeAt", "random", "unknown");

  return r.fits({
    clientId: r.inside(from, "clientId", (r, json) => r.text(json, 1, 64)),
    number: r.inside(from, "number", (r, json) => r.whole(json, 1, 9007199254740991)),
    digest: r.inside(from, "digest", (r, json) => r.bytes(json, 32, 32)),
    changes: r.inside(from, "changes", (r, json) => r.list(json, 4076, readChange)),
    run: r.inside(from, "run", (r, json) => r.whole(json, 0, 9007199254740991)),
    request: r.maybe(from, "request", readRunRequest),
    countsIn: r.inside(from, "countsIn", (r, json) => r.text(json, 0, 64)),
    madeIn: r.inside(from, "madeIn", (r, json) => r.text(json, 1, 64)),
    madeAt: r.inside(from, "madeAt", (r, json) => r.whole(json, 0, 281474976710655)),
    random: r.inside(from, "random", (r, json) => r.bytes(json, 16, 16)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  }, v1.encodeEdit);
};

const readEditContent = (r: JsonReader, json: Json): v1.EditContent => {
  const from = r.fields(json);

  r.only(from, "changes", "madeIn", "madeAt", "random", "run", "request", "countsIn", "unknown");

  return r.fits({
    changes: r.inside(from, "changes", (r, json) => r.list(json, 4076, readChange)),
    madeIn: r.inside(from, "madeIn", (r, json) => r.text(json, 1, 64)),
    madeAt: r.inside(from, "madeAt", (r, json) => r.whole(json, 0, 281474976710655)),
    random: r.inside(from, "random", (r, json) => r.bytes(json, 16, 16)),
    run: r.inside(from, "run", (r, json) => r.whole(json, 0, 9007199254740991)),
    request: r.maybe(from, "request", readRunRequest),
    countsIn: r.inside(from, "countsIn", (r, json) => r.text(json, 0, 64)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  }, v1.encodeEditContent);
};

const readFieldSet = (r: JsonReader, json: Json): v1.FieldSet => {
  const from = r.fields(json);

  r.only(from, "objectId", "field", "replaced", "replacedWriter", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    field: r.inside(from, "field", readField),
    replaced: r.inside(from, "replaced", readValue),
    replacedWriter: r.inside(from, "replacedWriter", (r, json) => r.whole(json, 0, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readPointSet = (r: JsonReader, json: Json): v1.PointSet => {
  const from = r.fields(json);

  r.only(from, "objectId", "point", "replaced", "replacedWriter", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    point: r.inside(from, "point", readPoint),
    replaced: r.inside(from, "replaced", readPoint),
    replacedWriter: r.inside(from, "replacedWriter", (r, json) => r.whole(json, 1, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readOrderSet = (r: JsonReader, json: Json): v1.OrderSet => {
  const from = r.fields(json);

  r.only(from, "objectId", "order", "replaced", "replacedWriter", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    order: r.inside(from, "order", (r, json) => r.bytes(json, 1, 64)),
    replaced: r.inside(from, "replaced", (r, json) => r.bytes(json, 1, 64)),
    replacedWriter: r.inside(from, "replacedWriter", (r, json) => r.whole(json, 1, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readMoved = (r: JsonReader, json: Json): v1.Moved => {
  const from = r.fields(json);

  r.only(from, "objectId", "place", "point", "replacedPlace", "replacedPlaceWriter", "replacedPoint", "replacedPointWriter", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    place: r.inside(from, "place", readPlace),
    point: r.inside(from, "point", readPoint),
    replacedPlace: r.inside(from, "replacedPlace", readPlace),
    replacedPlaceWriter: r.inside(from, "replacedPlaceWriter", (r, json) => r.whole(json, 1, 4294967295)),
    replacedPoint: r.inside(from, "replacedPoint", readPoint),
    replacedPointWriter: r.inside(from, "replacedPointWriter", (r, json) => r.whole(json, 1, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readAncestor = (r: JsonReader, json: Json): v1.Ancestor => {
  const from = r.fields(json);

  r.only(from, "id", "point", "unknown");

  return {
    id: r.inside(from, "id", (r, json) => r.text(json, 1, 64)),
    point: r.inside(from, "point", readPoint),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readDeleted = (r: JsonReader, json: Json): v1.Deleted => {
  const from = r.fields(json);

  r.only(from, "object", "ancestors", "unknown");

  return {
    object: r.inside(from, "object", readCanvasObject),
    ancestors: r.inside(from, "ancestors", (r, json) => r.list(json, 63, readAncestor)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readStoredChangeKind = (r: JsonReader, json: Json): v1.StoredChangeKind => {
  const from = r.fields(json);

  switch (from.get("case")) {
    case "created":
      r.only(from, "case", "value");

      return { case: "created", value: r.inside(from, "value", readCreate) };
    case "fieldSet":
      r.only(from, "case", "value");

      return { case: "fieldSet", value: r.inside(from, "value", readFieldSet) };
    case "deleted":
      r.only(from, "case", "value");

      return { case: "deleted", value: r.inside(from, "value", readDeleted) };
    case "moved":
      r.only(from, "case", "value");

      return { case: "moved", value: r.inside(from, "value", readMoved) };
    case "pointSet":
      r.only(from, "case", "value");

      return { case: "pointSet", value: r.inside(from, "value", readPointSet) };
    case "orderSet":
      r.only(from, "case", "value");

      return { case: "orderSet", value: r.inside(from, "value", readOrderSet) };
    case "unknown":
      r.only(from, "case");

      return { case: "unknown" };
    default:
      return r.stop(from.has("case") ? "unknown_case" : "missing", "case");
  }
};

const readStoredChange = (r: JsonReader, json: Json): v1.StoredChange => {
  const from = r.fields(json);

  r.only(from, "kind", "unknown");

  return {
    kind: r.inside(from, "kind", readStoredChangeKind),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readEntryKind = (r: JsonReader, json: Json): v1.EntryKind => {
  const from = r.fields(json);

  switch (from.get("case")) {
    case "edit":
      r.only(from, "case", "value");

      return { case: "edit", value: r.inside(from, "value", readSavedEdit) };
    case "runStarted":
      r.only(from, "case", "value");

      return { case: "runStarted", value: r.inside(from, "value", readRunStarted) };
    case "runEnded":
      r.only(from, "case", "value");

      return { case: "runEnded", value: r.inside(from, "value", readRunEnded) };
    case "undo":
      r.only(from, "case", "value");

      return { case: "undo", value: r.inside(from, "value", readUndo) };
    case "accessEnded":
      r.only(from, "case", "value");

      return { case: "accessEnded", value: r.inside(from, "value", readAccessEnded) };
    case "clientsForgotten":
      r.only(from, "case", "value");

      return { case: "clientsForgotten", value: r.inside(from, "value", readClientsForgotten) };
    case "unknown":
      r.only(from, "case");

      return { case: "unknown" };
    default:
      return r.stop(from.has("case") ? "unknown_case" : "missing", "case");
  }
};

const readEntry = (r: JsonReader, json: Json): v1.Entry => {
  const from = r.fields(json);

  r.only(from, "format", "writers", "savedAt", "kind", "unknown");

  return r.fits({
    format: r.inside(from, "format", (r, json) => r.whole(json, 1, 4294967295)),
    writers: r.inside(from, "writers", (r, json) => r.list(json, 13599, readAuthor)),
    savedAt: r.inside(from, "savedAt", (r, json) => r.whole(json, 1, 9007199254740991)),
    kind: r.inside(from, "kind", readEntryKind),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  }, v1.encodeEntry);
};

const readSavedEdit = (r: JsonReader, json: Json): v1.SavedEdit => {
  const from = r.fields(json);

  r.only(from, "clientId", "number", "digest", "changes", "oldestOpenEdit", "unknown");

  return {
    clientId: r.inside(from, "clientId", (r, json) => r.text(json, 1, 64)),
    number: r.inside(from, "number", (r, json) => r.whole(json, 1, 9007199254740991)),
    digest: r.inside(from, "digest", (r, json) => r.bytes(json, 32, 32)),
    changes: r.inside(from, "changes", (r, json) => r.list(json, 4076, readStoredChange)),
    oldestOpenEdit: r.inside(from, "oldestOpenEdit", (r, json) => r.whole(json, 1, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readRunStarted = (r: JsonReader, json: Json): v1.RunStarted => {
  const from = r.fields(json);

  r.only(from, "clientId", "number", "digest", "name", "oldestOpenEdit", "plannedObjects", "unknown");

  return {
    clientId: r.inside(from, "clientId", (r, json) => r.text(json, 1, 64)),
    number: r.inside(from, "number", (r, json) => r.whole(json, 1, 9007199254740991)),
    digest: r.inside(from, "digest", (r, json) => r.bytes(json, 32, 32)),
    name: r.inside(from, "name", (r, json) => r.text(json, 1, 128)),
    oldestOpenEdit: r.inside(from, "oldestOpenEdit", (r, json) => r.whole(json, 1, 9007199254740991)),
    plannedObjects: r.inside(from, "plannedObjects", (r, json) => r.whole(json, 0, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readRunEnded = (r: JsonReader, json: Json): v1.RunEnded => {
  const from = r.fields(json);

  r.only(from, "clientId", "number", "digest", "run", "oldestOpenEdit", "reason", "unknown");

  return {
    clientId: r.inside(from, "clientId", (r, json) => r.text(json, 1, 64)),
    number: r.inside(from, "number", (r, json) => r.whole(json, 1, 9007199254740991)),
    digest: r.inside(from, "digest", (r, json) => r.bytes(json, 32, 32)),
    run: r.inside(from, "run", (r, json) => r.whole(json, 1, 9007199254740991)),
    oldestOpenEdit: r.inside(from, "oldestOpenEdit", (r, json) => r.whole(json, 1, 9007199254740991)),
    reason: r.inside(from, "reason", (r, json) => r.whole(json, 1, 2147483647)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readFieldBack = (r: JsonReader, json: Json): v1.FieldBack => {
  const from = r.fields(json);

  r.only(from, "name", "value", "writer", "unknown");

  return {
    name: r.inside(from, "name", (r, json) => r.text(json, 1, 64)),
    value: r.maybe(from, "value", readValue),
    writer: r.inside(from, "writer", (r, json) => r.whole(json, 0, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readKept = (r: JsonReader, json: Json): v1.Kept => {
  const from = r.fields(json);

  r.only(from, "field", "reason", "writer", "unknown");

  return {
    field: r.inside(from, "field", (r, json) => r.text(json, 1, 64)),
    reason: r.inside(from, "reason", (r, json) => r.whole(json, 1, 2147483647)),
    writer: r.inside(from, "writer", (r, json) => r.whole(json, 0, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readUndoneObject = (r: JsonReader, json: Json): v1.UndoneObject => {
  const from = r.fields(json);

  r.only(from, "objectId", "back", "keptFields", "place", "placeStays", "placeWriter", "point", "pointStays", "pointWriter", "objectStays", "objectWriter", "removed", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    back: r.inside(from, "back", (r, json) => r.list(json, 1014, readFieldBack)),
    keptFields: r.inside(from, "keptFields", (r, json) => r.list(json, 1014, readKept)),
    place: r.maybe(from, "place", readPlace),
    placeStays: r.inside(from, "placeStays", (r, json) => r.whole(json, 0, 2147483647)),
    placeWriter: r.inside(from, "placeWriter", (r, json) => r.whole(json, 0, 4294967295)),
    point: r.maybe(from, "point", readPoint),
    pointStays: r.inside(from, "pointStays", (r, json) => r.whole(json, 0, 2147483647)),
    pointWriter: r.inside(from, "pointWriter", (r, json) => r.whole(json, 0, 4294967295)),
    objectStays: r.inside(from, "objectStays", (r, json) => r.whole(json, 0, 2147483647)),
    objectWriter: r.inside(from, "objectWriter", (r, json) => r.whole(json, 0, 4294967295)),
    removed: r.inside(from, "removed", (r, json) => r.flag(json)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readReturned = (r: JsonReader, json: Json): v1.Returned => {
  const from = r.fields(json);

  r.only(from, "object", "elsewhere", "clamped", "unknown");

  return {
    object: r.inside(from, "object", readCanvasObject),
    elsewhere: r.inside(from, "elsewhere", (r, json) => r.flag(json)),
    clamped: r.inside(from, "clamped", (r, json) => r.flag(json)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readUndo = (r: JsonReader, json: Json): v1.Undo => {
  const from = r.fields(json);

  r.only(from, "clientId", "number", "digest", "run", "oldestOpenEdit", "objects", "returned", "unknown");

  return {
    clientId: r.inside(from, "clientId", (r, json) => r.text(json, 1, 64)),
    number: r.inside(from, "number", (r, json) => r.whole(json, 1, 9007199254740991)),
    digest: r.inside(from, "digest", (r, json) => r.bytes(json, 32, 32)),
    run: r.inside(from, "run", (r, json) => r.whole(json, 1, 9007199254740991)),
    oldestOpenEdit: r.inside(from, "oldestOpenEdit", (r, json) => r.whole(json, 1, 9007199254740991)),
    objects: r.inside(from, "objects", (r, json) => r.list(json, 20399, readUndoneObject)),
    returned: r.inside(from, "returned", (r, json) => r.list(json, 20399, readReturned)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readAccessEnded = (r: JsonReader, json: Json): v1.AccessEnded => {
  const from = r.fields(json);

  r.only(from, "personId", "endsRuns", "requestId", "by", "unknown");

  return {
    personId: r.inside(from, "personId", (r, json) => r.text(json, 1, 64)),
    endsRuns: r.inside(from, "endsRuns", (r, json) => r.flag(json)),
    requestId: r.inside(from, "requestId", (r, json) => r.bytes(json, 16, 16)),
    by: r.inside(from, "by", (r, json) => r.text(json, 0, 64)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readClientsForgotten = (r: JsonReader, json: Json): v1.ClientsForgotten => {
  const from = r.fields(json);

  r.only(from, "upTo", "unknown");

  return {
    upTo: r.inside(from, "upTo", (r, json) => r.whole(json, 1, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readEntries = (r: JsonReader, json: Json): v1.Entries => {
  const from = r.fields(json);

  r.only(from, "after", "entries", "unknown");

  return {
    after: r.inside(from, "after", (r, json) => r.whole(json, 0, 9007199254740991)),
    entries: r.inside(from, "entries", (r, json) => r.list(json, 10000, (r, json) => r.bytes(json, 1, 4194304))),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readSnapshotField = (r: JsonReader, json: Json): v1.SnapshotField => {
  const from = r.fields(json);

  r.only(from, "name", "value", "writer", "position", "unknown");

  return {
    name: r.inside(from, "name", (r, json) => r.text(json, 1, 64)),
    value: r.inside(from, "value", readValue),
    writer: r.inside(from, "writer", (r, json) => r.whole(json, 1, 4294967295)),
    position: r.inside(from, "position", (r, json) => r.whole(json, 1, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readSnapshotObject = (r: JsonReader, json: Json): v1.SnapshotObject => {
  const from = r.fields(json);

  r.only(from, "id", "type", "fields", "gonePosition", "place", "placeWriter", "placePosition", "point", "pointWriter", "pointPosition", "unknown");

  return {
    id: r.inside(from, "id", (r, json) => r.text(json, 1, 64)),
    type: r.inside(from, "type", (r, json) => r.text(json, 1, 64)),
    fields: r.inside(from, "fields", (r, json) => r.list(json, 1014, readSnapshotField)),
    gonePosition: r.inside(from, "gonePosition", (r, json) => r.whole(json, 0, 9007199254740991)),
    place: r.inside(from, "place", readPlace),
    placeWriter: r.inside(from, "placeWriter", (r, json) => r.whole(json, 1, 4294967295)),
    placePosition: r.inside(from, "placePosition", (r, json) => r.whole(json, 1, 9007199254740991)),
    point: r.inside(from, "point", readPoint),
    pointWriter: r.inside(from, "pointWriter", (r, json) => r.whole(json, 1, 4294967295)),
    pointPosition: r.inside(from, "pointPosition", (r, json) => r.whole(json, 1, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readSavedNumber = (r: JsonReader, json: Json): v1.SavedNumber => {
  const from = r.fields(json);

  r.only(from, "number", "digest", "position", "unknown");

  return {
    number: r.inside(from, "number", (r, json) => r.whole(json, 1, 9007199254740991)),
    digest: r.inside(from, "digest", (r, json) => r.bytes(json, 32, 32)),
    position: r.inside(from, "position", (r, json) => r.whole(json, 1, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readSnapshotClient = (r: JsonReader, json: Json): v1.SnapshotClient => {
  const from = r.fields(json);

  r.only(from, "clientId", "floor", "saved", "lastSavedAt", "unknown");

  return {
    clientId: r.inside(from, "clientId", (r, json) => r.text(json, 1, 64)),
    floor: r.inside(from, "floor", (r, json) => r.whole(json, 1, 9007199254740991)),
    saved: r.inside(from, "saved", (r, json) => r.list(json, 1000000, readSavedNumber)),
    lastSavedAt: r.inside(from, "lastSavedAt", (r, json) => r.whole(json, 1, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readEarlierField = (r: JsonReader, json: Json): v1.EarlierField => {
  const from = r.fields(json);

  r.only(from, "name", "value", "writer", "unknown");

  return {
    name: r.inside(from, "name", (r, json) => r.text(json, 1, 64)),
    value: r.maybe(from, "value", readValue),
    writer: r.inside(from, "writer", (r, json) => r.whole(json, 0, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readEarlierMove = (r: JsonReader, json: Json): v1.EarlierMove => {
  const from = r.fields(json);

  r.only(from, "place", "placeWriter", "point", "pointWriter", "movedAt", "movedChange", "unknown");

  return {
    place: r.inside(from, "place", readPlace),
    placeWriter: r.inside(from, "placeWriter", (r, json) => r.whole(json, 1, 4294967295)),
    point: r.inside(from, "point", readPoint),
    pointWriter: r.inside(from, "pointWriter", (r, json) => r.whole(json, 1, 4294967295)),
    movedAt: r.inside(from, "movedAt", (r, json) => r.whole(json, 1, 9007199254740991)),
    movedChange: r.inside(from, "movedChange", (r, json) => r.whole(json, 0, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readEarlierOrder = (r: JsonReader, json: Json): v1.EarlierOrder => {
  const from = r.fields(json);

  r.only(from, "order", "writer", "unknown");

  return {
    order: r.inside(from, "order", (r, json) => r.bytes(json, 0, 64)),
    writer: r.inside(from, "writer", (r, json) => r.whole(json, 0, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readEarlierPoint = (r: JsonReader, json: Json): v1.EarlierPoint => {
  const from = r.fields(json);

  r.only(from, "point", "writer", "unknown");

  return {
    point: r.maybe(from, "point", readPoint),
    writer: r.inside(from, "writer", (r, json) => r.whole(json, 0, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readMade = (r: JsonReader, json: Json): v1.Made => {
  const from = r.fields(json);

  r.only(from, "unknown");

  return {
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readEarlierAncestors = (r: JsonReader, json: Json): v1.EarlierAncestors => {
  const from = r.fields(json);

  r.only(from, "ancestors", "deletedAt", "deletedChange", "unknown");

  return {
    ancestors: r.inside(from, "ancestors", (r, json) => r.list(json, 63, readAncestor)),
    deletedAt: r.inside(from, "deletedAt", (r, json) => r.whole(json, 1, 9007199254740991)),
    deletedChange: r.inside(from, "deletedChange", (r, json) => r.whole(json, 0, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readEarlierKind = (r: JsonReader, json: Json): v1.EarlierKind => {
  const from = r.fields(json);

  switch (from.get("case")) {
    case "made":
      r.only(from, "case", "value");

      return { case: "made", value: r.inside(from, "value", readMade) };
    case "object":
      r.only(from, "case", "value");

      return { case: "object", value: r.inside(from, "value", readCanvasObject) };
    case "ancestors":
      r.only(from, "case", "value");

      return { case: "ancestors", value: r.inside(from, "value", readEarlierAncestors) };
    case "move":
      r.only(from, "case", "value");

      return { case: "move", value: r.inside(from, "value", readEarlierMove) };
    case "order":
      r.only(from, "case", "value");

      return { case: "order", value: r.inside(from, "value", readEarlierOrder) };
    case "point":
      r.only(from, "case", "value");

      return { case: "point", value: r.inside(from, "value", readEarlierPoint) };
    case "field":
      r.only(from, "case", "value");

      return { case: "field", value: r.inside(from, "value", readEarlierField) };
    case "unknown":
      r.only(from, "case");

      return { case: "unknown" };
    default:
      return r.stop(from.has("case") ? "unknown_case" : "missing", "case");
  }
};

const readEarlier = (r: JsonReader, json: Json): v1.Earlier => {
  const from = r.fields(json);

  r.only(from, "objectId", "kind", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    kind: r.inside(from, "kind", readEarlierKind),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readSnapshotRun = (r: JsonReader, json: Json): v1.SnapshotRun => {
  const from = r.fields(json);

  r.only(from, "author", "stage", "closedAt", "tooOld", "earlier", "undoSize", "undoItems", "unknown");

  return {
    author: r.inside(from, "author", (r, json) => r.whole(json, 1, 4294967295)),
    stage: r.inside(from, "stage", (r, json) => r.whole(json, 1, 2147483647)),
    closedAt: r.inside(from, "closedAt", (r, json) => r.whole(json, 0, 9007199254740991)),
    tooOld: r.inside(from, "tooOld", (r, json) => r.flag(json)),
    earlier: r.inside(from, "earlier", (r, json) => r.list(json, 1000000, readEarlier)),
    undoSize: r.inside(from, "undoSize", (r, json) => r.whole(json, 0, 9007199254740991)),
    undoItems: r.inside(from, "undoItems", (r, json) => r.whole(json, 0, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readLastStop = (r: JsonReader, json: Json): v1.LastStop => {
  const from = r.fields(json);

  r.only(from, "agentId", "personId", "position", "unknown");

  return {
    agentId: r.inside(from, "agentId", (r, json) => r.text(json, 1, 64)),
    personId: r.inside(from, "personId", (r, json) => r.text(json, 1, 64)),
    position: r.inside(from, "position", (r, json) => r.whole(json, 1, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readAccessEnd = (r: JsonReader, json: Json): v1.AccessEnd => {
  const from = r.fields(json);

  r.only(from, "personId", "position", "unknown");

  return {
    personId: r.inside(from, "personId", (r, json) => r.text(json, 1, 64)),
    position: r.inside(from, "position", (r, json) => r.whole(json, 1, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readSnapshotPart = (r: JsonReader, json: Json): v1.SnapshotPart => {
  const from = r.fields(json);

  r.only(from, "format", "position", "number", "more", "writers", "objects", "deletedIds", "clients", "runs", "forgottenRun", "lastStops", "accessEnds", "unknown");

  return r.fits({
    format: r.inside(from, "format", (r, json) => r.whole(json, 1, 4294967295)),
    position: r.inside(from, "position", (r, json) => r.whole(json, 0, 9007199254740991)),
    number: r.inside(from, "number", (r, json) => r.whole(json, 0, 4294967295)),
    more: r.inside(from, "more", (r, json) => r.flag(json)),
    writers: r.inside(from, "writers", (r, json) => r.list(json, 1000000, readAuthor)),
    objects: r.inside(from, "objects", (r, json) => r.list(json, 1000000, readSnapshotObject)),
    deletedIds: r.inside(from, "deletedIds", (r, json) => r.list(json, 1000000, (r, json) => r.text(json, 1, 64))),
    clients: r.inside(from, "clients", (r, json) => r.list(json, 1000000, readSnapshotClient)),
    runs: r.inside(from, "runs", (r, json) => r.list(json, 1000000, readSnapshotRun)),
    forgottenRun: r.inside(from, "forgottenRun", (r, json) => r.whole(json, 0, 9007199254740991)),
    lastStops: r.inside(from, "lastStops", (r, json) => r.list(json, 1000000, readLastStop)),
    accessEnds: r.inside(from, "accessEnds", (r, json) => r.list(json, 1000000, readAccessEnd)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  }, v1.encodeSnapshotPart);
};

const readSaved = (r: JsonReader, json: Json): v1.Saved => {
  const from = r.fields(json);

  r.only(from, "position", "unknown");

  return {
    position: r.inside(from, "position", (r, json) => r.whole(json, 1, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readForgotten = (r: JsonReader, json: Json): v1.Forgotten => {
  const from = r.fields(json);

  r.only(from, "upTo", "unknown");

  return {
    upTo: r.inside(from, "upTo", (r, json) => r.whole(json, 0, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readCannotTell = (r: JsonReader, json: Json): v1.CannotTell => {
  const from = r.fields(json);

  r.only(from, "unknown");

  return {
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readRefused = (r: JsonReader, json: Json): v1.Refused => {
  const from = r.fields(json);

  r.only(from, "reason", "unknown");

  return {
    reason: r.inside(from, "reason", (r, json) => r.whole(json, 1, 2147483647)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readUndone = (r: JsonReader, json: Json): v1.Undone => {
  const from = r.fields(json);

  r.only(from, "position", "unknown");

  return {
    position: r.inside(from, "position", (r, json) => r.whole(json, 1, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readAnswerOutcome = (r: JsonReader, json: Json): v1.AnswerOutcome => {
  const from = r.fields(json);

  switch (from.get("case")) {
    case "saved":
      r.only(from, "case", "value");

      return { case: "saved", value: r.inside(from, "value", readSaved) };
    case "refused":
      r.only(from, "case", "value");

      return { case: "refused", value: r.inside(from, "value", readRefused) };
    case "forgotten":
      r.only(from, "case", "value");

      return { case: "forgotten", value: r.inside(from, "value", readForgotten) };
    case "undone":
      r.only(from, "case", "value");

      return { case: "undone", value: r.inside(from, "value", readUndone) };
    case "cannotTell":
      r.only(from, "case", "value");

      return { case: "cannotTell", value: r.inside(from, "value", readCannotTell) };
    case "unknown":
      r.only(from, "case");

      return { case: "unknown" };
    default:
      return r.stop(from.has("case") ? "unknown_case" : "missing", "case");
  }
};

const readAnswer = (r: JsonReader, json: Json): v1.Answer => {
  const from = r.fields(json);

  r.only(from, "clientId", "editNumber", "outcome", "unknown");

  return {
    clientId: r.inside(from, "clientId", (r, json) => r.text(json, 1, 64)),
    editNumber: r.inside(from, "editNumber", (r, json) => r.whole(json, 1, 9007199254740991)),
    outcome: r.inside(from, "outcome", readAnswerOutcome),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readQuestion = (r: JsonReader, json: Json): v1.Question => {
  const from = r.fields(json);

  r.only(from, "editNumber", "digest", "madeIn", "madeAt", "random", "unknown");

  return {
    editNumber: r.inside(from, "editNumber", (r, json) => r.whole(json, 1, 9007199254740991)),
    digest: r.inside(from, "digest", (r, json) => r.bytes(json, 32, 32)),
    madeIn: r.inside(from, "madeIn", (r, json) => r.text(json, 1, 64)),
    madeAt: r.inside(from, "madeAt", (r, json) => r.whole(json, 0, 281474976710655)),
    random: r.inside(from, "random", (r, json) => r.bytes(json, 16, 16)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readNotInLog = (r: JsonReader, json: Json): v1.NotInLog => {
  const from = r.fields(json);

  r.only(from, "upTo", "unknown");

  return {
    upTo: r.inside(from, "upTo", (r, json) => r.whole(json, 0, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readFoundOutcome = (r: JsonReader, json: Json): v1.FoundOutcome => {
  const from = r.fields(json);

  switch (from.get("case")) {
    case "saved":
      r.only(from, "case", "value");

      return { case: "saved", value: r.inside(from, "value", readSaved) };
    case "notInLog":
      r.only(from, "case", "value");

      return { case: "notInLog", value: r.inside(from, "value", readNotInLog) };
    case "cannotTell":
      r.only(from, "case", "value");

      return { case: "cannotTell", value: r.inside(from, "value", readCannotTell) };
    case "refused":
      r.only(from, "case", "value");

      return { case: "refused", value: r.inside(from, "value", readRefused) };
    case "unknown":
      r.only(from, "case");

      return { case: "unknown" };
    default:
      return r.stop(from.has("case") ? "unknown_case" : "missing", "case");
  }
};

const readFound = (r: JsonReader, json: Json): v1.Found => {
  const from = r.fields(json);

  r.only(from, "editNumber", "random", "outcome", "unknown");

  return {
    editNumber: r.inside(from, "editNumber", (r, json) => r.whole(json, 1, 9007199254740991)),
    random: r.inside(from, "random", (r, json) => r.bytes(json, 16, 16)),
    outcome: r.inside(from, "outcome", readFoundOutcome),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readHello = (r: JsonReader, json: Json): v1.Hello => {
  const from = r.fields(json);

  r.only(from, "protocol", "clientId", "historyId", "position", "page", "pass", "unknown");

  return {
    protocol: r.inside(from, "protocol", (r, json) => r.whole(json, 1, 4294967295)),
    clientId: r.inside(from, "clientId", (r, json) => r.text(json, 0, 64)),
    historyId: r.inside(from, "historyId", (r, json) => r.text(json, 0, 64)),
    position: r.inside(from, "position", (r, json) => r.whole(json, 0, 9007199254740991)),
    page: r.inside(from, "page", (r, json) => r.bytes(json, 0, 16)),
    pass: r.inside(from, "pass", (r, json) => r.text(json, 0, 4096)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readNewPass = (r: JsonReader, json: Json): v1.NewPass => {
  const from = r.fields(json);

  r.only(from, "pass", "unknown");

  return {
    pass: r.inside(from, "pass", (r, json) => r.text(json, 1, 4096)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readDragPreview = (r: JsonReader, json: Json): v1.DragPreview => {
  const from = r.fields(json);

  r.only(from, "objectId", "fields", "nextEdit", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    fields: r.inside(from, "fields", (r, json) => r.list(json, 1014, readField)),
    nextEdit: r.inside(from, "nextEdit", (r, json) => r.whole(json, 1, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readMark = (r: JsonReader, json: Json): v1.Mark => {
  const from = r.fields(json);

  r.only(from, "bytes", "unknown");

  return {
    bytes: r.inside(from, "bytes", (r, json) => r.bytes(json, 8, 8)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readPing = (r: JsonReader, json: Json): v1.Ping => {
  const from = r.fields(json);

  r.only(from, "unknown");

  return {
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readHold = (r: JsonReader, json: Json): v1.Hold => {
  const from = r.fields(json);

  r.only(from, "grab", "objectIds", "over", "unknown");

  return {
    grab: r.inside(from, "grab", (r, json) => r.whole(json, 1, 9007199254740991)),
    objectIds: r.inside(from, "objectIds", (r, json) => r.list(json, 100, (r, json) => r.text(json, 1, 64))),
    over: r.inside(from, "over", (r, json) => r.flag(json)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readClientMessageKind = (r: JsonReader, json: Json): v1.ClientMessageKind => {
  const from = r.fields(json);

  switch (from.get("case")) {
    case "hello":
      r.only(from, "case", "value");

      return { case: "hello", value: r.inside(from, "value", readHello) };
    case "edit":
      r.only(from, "case", "value");

      return { case: "edit", value: r.inside(from, "value", readEdit) };
    case "drag":
      r.only(from, "case", "value");

      return { case: "drag", value: r.inside(from, "value", readDragPreview) };
    case "ping":
      r.only(from, "case", "value");

      return { case: "ping", value: r.inside(from, "value", readPing) };
    case "mark":
      r.only(from, "case", "value");

      return { case: "mark", value: r.inside(from, "value", readMark) };
    case "hold":
      r.only(from, "case", "value");

      return { case: "hold", value: r.inside(from, "value", readHold) };
    case "question":
      r.only(from, "case", "value");

      return { case: "question", value: r.inside(from, "value", readQuestion) };
    case "newPass":
      r.only(from, "case", "value");

      return { case: "newPass", value: r.inside(from, "value", readNewPass) };
    case "unknown":
      r.only(from, "case");

      return { case: "unknown" };
    default:
      return r.stop(from.has("case") ? "unknown_case" : "missing", "case");
  }
};

const readClientMessage = (r: JsonReader, json: Json): v1.ClientMessage => {
  const from = r.fields(json);

  r.only(from, "oldestOpenEdit", "kind", "unknown");

  return r.fits({
    oldestOpenEdit: r.inside(from, "oldestOpenEdit", (r, json) => r.whole(json, 1, 9007199254740991)),
    kind: r.inside(from, "kind", readClientMessageKind),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  }, v1.encodeClientMessage);
};

const readWelcome = (r: JsonReader, json: Json): v1.Welcome => {
  const from = r.fields(json);

  r.only(from, "you", "clientId", "historyId", "position", "unreadUpTo", "unknown");

  return {
    you: r.inside(from, "you", readSender),
    clientId: r.inside(from, "clientId", (r, json) => r.text(json, 1, 64)),
    historyId: r.inside(from, "historyId", (r, json) => r.text(json, 1, 64)),
    position: r.inside(from, "position", (r, json) => r.whole(json, 0, 9007199254740991)),
    unreadUpTo: r.inside(from, "unreadUpTo", (r, json) => r.whole(json, 0, 9007199254740991)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readPeerDrag = (r: JsonReader, json: Json): v1.PeerDrag => {
  const from = r.fields(json);

  r.only(from, "sender", "clientId", "drag", "unknown");

  return {
    sender: r.inside(from, "sender", readSender),
    clientId: r.inside(from, "clientId", (r, json) => r.text(json, 1, 64)),
    drag: r.inside(from, "drag", readDragPreview),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readDragsOver = (r: JsonReader, json: Json): v1.DragsOver => {
  const from = r.fields(json);

  r.only(from, "unknown");

  return {
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readEntryPart = (r: JsonReader, json: Json): v1.EntryPart => {
  const from = r.fields(json);

  r.only(from, "position", "offset", "size", "bytes", "unknown");

  return {
    position: r.inside(from, "position", (r, json) => r.whole(json, 1, 9007199254740991)),
    offset: r.inside(from, "offset", (r, json) => r.whole(json, 0, 4294967295)),
    size: r.inside(from, "size", (r, json) => r.whole(json, 1, 4294967295)),
    bytes: r.inside(from, "bytes", (r, json) => r.bytes(json, 1, 8192)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readReconnect = (r: JsonReader, json: Json): v1.Reconnect => {
  const from = r.fields(json);

  r.only(from, "reason", "unknown");

  return {
    reason: r.inside(from, "reason", (r, json) => r.whole(json, 1, 2147483647)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readHoldGranted = (r: JsonReader, json: Json): v1.HoldGranted => {
  const from = r.fields(json);

  r.only(from, "grab", "lifeMs", "unknown");

  return {
    grab: r.inside(from, "grab", (r, json) => r.whole(json, 1, 9007199254740991)),
    lifeMs: r.inside(from, "lifeMs", (r, json) => r.whole(json, 1, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readPassWanted = (r: JsonReader, json: Json): v1.PassWanted => {
  const from = r.fields(json);

  r.only(from, "unknown");

  return {
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readRights = (r: JsonReader, json: Json): v1.Rights => {
  const from = r.fields(json);

  r.only(from, "canView", "canComment", "canSuggest", "canEdit", "canApprove", "canExport", "canAdmin", "unknown");

  return {
    canView: r.inside(from, "canView", (r, json) => r.flag(json)),
    canComment: r.inside(from, "canComment", (r, json) => r.flag(json)),
    canSuggest: r.inside(from, "canSuggest", (r, json) => r.flag(json)),
    canEdit: r.inside(from, "canEdit", (r, json) => r.flag(json)),
    canApprove: r.inside(from, "canApprove", (r, json) => r.flag(json)),
    canExport: r.inside(from, "canExport", (r, json) => r.flag(json)),
    canAdmin: r.inside(from, "canAdmin", (r, json) => r.flag(json)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readRefusedHeld = (r: JsonReader, json: Json): v1.RefusedHeld => {
  const from = r.fields(json);

  r.only(from, "clientId", "editNumber", "held", "unknown");

  return {
    clientId: r.inside(from, "clientId", (r, json) => r.text(json, 1, 64)),
    editNumber: r.inside(from, "editNumber", (r, json) => r.whole(json, 1, 9007199254740991)),
    held: r.inside(from, "held", (r, json) => r.list(json, 8, readHeld)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readHeld = (r: JsonReader, json: Json): v1.Held => {
  const from = r.fields(json);

  r.only(from, "objectId", "holder", "leftMs", "unknown");

  return {
    objectId: r.inside(from, "objectId", (r, json) => r.text(json, 1, 64)),
    holder: r.inside(from, "holder", readSender),
    leftMs: r.inside(from, "leftMs", (r, json) => r.whole(json, 1, 4294967295)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readPong = (r: JsonReader, json: Json): v1.Pong => {
  const from = r.fields(json);

  r.only(from, "unknown");

  return {
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readLater = (r: JsonReader, json: Json): v1.Later => {
  const from = r.fields(json);

  r.only(from, "editNumber", "reason", "unknown");

  return {
    editNumber: r.inside(from, "editNumber", (r, json) => r.whole(json, 1, 9007199254740991)),
    reason: r.inside(from, "reason", (r, json) => r.whole(json, 0, 2147483647)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readCompressed = (r: JsonReader, json: Json): v1.Compressed => {
  const from = r.fields(json);

  r.only(from, "size", "deflate", "unknown");

  return {
    size: r.inside(from, "size", (r, json) => r.whole(json, 1, 16777216)),
    deflate: r.inside(from, "deflate", (r, json) => r.bytes(json, 1, 16777216)),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  };
};

const readServerMessageKind = (r: JsonReader, json: Json): v1.ServerMessageKind => {
  const from = r.fields(json);

  switch (from.get("case")) {
    case "welcome":
      r.only(from, "case", "value");

      return { case: "welcome", value: r.inside(from, "value", readWelcome) };
    case "entries":
      r.only(from, "case", "value");

      return { case: "entries", value: r.inside(from, "value", readEntries) };
    case "answer":
      r.only(from, "case", "value");

      return { case: "answer", value: r.inside(from, "value", readAnswer) };
    case "reconnect":
      r.only(from, "case", "value");

      return { case: "reconnect", value: r.inside(from, "value", readReconnect) };
    case "drag":
      r.only(from, "case", "value");

      return { case: "drag", value: r.inside(from, "value", readPeerDrag) };
    case "compressed":
      r.only(from, "case", "value");

      return { case: "compressed", value: r.inside(from, "value", readCompressed) };
    case "pong":
      r.only(from, "case", "value");

      return { case: "pong", value: r.inside(from, "value", readPong) };
    case "later":
      r.only(from, "case", "value");

      return { case: "later", value: r.inside(from, "value", readLater) };
    case "part":
      r.only(from, "case", "value");

      return { case: "part", value: r.inside(from, "value", readEntryPart) };
    case "dragsOver":
      r.only(from, "case", "value");

      return { case: "dragsOver", value: r.inside(from, "value", readDragsOver) };
    case "mark":
      r.only(from, "case", "value");

      return { case: "mark", value: r.inside(from, "value", readMark) };
    case "holdGranted":
      r.only(from, "case", "value");

      return { case: "holdGranted", value: r.inside(from, "value", readHoldGranted) };
    case "refusedHeld":
      r.only(from, "case", "value");

      return { case: "refusedHeld", value: r.inside(from, "value", readRefusedHeld) };
    case "found":
      r.only(from, "case", "value");

      return { case: "found", value: r.inside(from, "value", readFound) };
    case "passWanted":
      r.only(from, "case", "value");

      return { case: "passWanted", value: r.inside(from, "value", readPassWanted) };
    case "rights":
      r.only(from, "case", "value");

      return { case: "rights", value: r.inside(from, "value", readRights) };
    case "unknown":
      r.only(from, "case");

      return { case: "unknown" };
    default:
      return r.stop(from.has("case") ? "unknown_case" : "missing", "case");
  }
};

const readServerMessage = (r: JsonReader, json: Json): v1.ServerMessage => {
  const from = r.fields(json);

  r.only(from, "kind", "unknown");

  return r.fits({
    kind: r.inside(from, "kind", readServerMessageKind),
    unknown: r.maybe(from, "unknown", readAnyBytes),
  }, v1.encodeServerMessage);
};

const writeNothing = (value: v1.Nothing): NothingJson => ({
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeValueKind = (kind: v1.ValueKind): ValueKindJson => {
  switch (kind.case) {
    case "nothing":
      return { case: "nothing", value: writeNothing(kind.value) };
    case "flag":
      return { case: "flag", value: kind.value };
    case "whole":
      return { case: "whole", value: kind.value };
    case "text":
      return { case: "text", value: kind.value };
    case "data":
      return { case: "data", value: base64(kind.value) };
    case "unknown":
      return { case: "unknown" };
  }
};

const writeValue = (value: v1.Value): ValueJson => ({
  kind: writeValueKind(value.kind),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeAuthor = (value: v1.Author): AuthorJson => ({
  id: value.id,
  ...(value.agent === undefined ? null : { agent: writeAgent(value.agent) }),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeAgent = (value: v1.Agent): AgentJson => ({
  run: value.run,
  personId: value.personId,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSender = (value: v1.Sender): SenderJson => ({
  id: value.id,
  ...(value.agent === undefined ? null : { agent: writeSenderAgent(value.agent) }),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSenderAgent = (value: v1.SenderAgent): SenderAgentJson => ({
  personId: value.personId,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeField = (value: v1.Field): FieldJson => ({
  name: value.name,
  value: writeValue(value.value),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeStoredField = (value: v1.StoredField): StoredFieldJson => ({
  name: value.name,
  value: writeValue(value.value),
  writer: value.writer,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writePlace = (value: v1.Place): PlaceJson => ({
  parentId: value.parentId,
  order: base64(value.order),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writePoint = (value: v1.Point): PointJson => ({
  x: value.x,
  y: value.y,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeCanvasObject = (value: v1.CanvasObject): CanvasObjectJson => ({
  id: value.id,
  type: value.type,
  fields: value.fields.map(writeStoredField),
  place: writePlace(value.place),
  placeWriter: value.placeWriter,
  point: writePoint(value.point),
  pointWriter: value.pointWriter,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeCreate = (value: v1.Create): CreateJson => ({
  objectId: value.objectId,
  type: value.type,
  fields: value.fields.map(writeField),
  place: writePlace(value.place),
  point: writePoint(value.point),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSetField = (value: v1.SetField): SetFieldJson => ({
  objectId: value.objectId,
  field: writeField(value.field),
  type: value.type,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeDelete = (value: v1.Delete): DeleteJson => ({
  objectId: value.objectId,
  from: writeFrom(value.from),
  type: value.type,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeFrom = (value: v1.From): FromJson => ({
  parentId: value.parentId,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSetPoint = (value: v1.SetPoint): SetPointJson => ({
  objectId: value.objectId,
  from: writeFrom(value.from),
  point: writePoint(value.point),
  type: value.type,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSetOrder = (value: v1.SetOrder): SetOrderJson => ({
  objectId: value.objectId,
  from: writeFrom(value.from),
  order: base64(value.order),
  type: value.type,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeMove = (value: v1.Move): MoveJson => ({
  objectId: value.objectId,
  ...(value.from === undefined ? null : { from: writeFrom(value.from) }),
  place: writePlace(value.place),
  point: writePoint(value.point),
  type: value.type,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeChangeKind = (kind: v1.ChangeKind): ChangeKindJson => {
  switch (kind.case) {
    case "create":
      return { case: "create", value: writeCreate(kind.value) };
    case "setField":
      return { case: "setField", value: writeSetField(kind.value) };
    case "delete":
      return { case: "delete", value: writeDelete(kind.value) };
    case "move":
      return { case: "move", value: writeMove(kind.value) };
    case "setPoint":
      return { case: "setPoint", value: writeSetPoint(kind.value) };
    case "setOrder":
      return { case: "setOrder", value: writeSetOrder(kind.value) };
    case "unknown":
      return { case: "unknown" };
  }
};

const writeChange = (value: v1.Change): ChangeJson => ({
  kind: writeChangeKind(value.kind),
  seenUpTo: value.seenUpTo,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeStartRun = (value: v1.StartRun): StartRunJson => ({
  name: value.name,
  plannedObjects: value.plannedObjects,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeEndRun = (value: v1.EndRun): EndRunJson => ({
  run: value.run,
  reason: value.reason,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeUndoRun = (value: v1.UndoRun): UndoRunJson => ({
  run: value.run,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeRunRequestKind = (kind: v1.RunRequestKind): RunRequestKindJson => {
  switch (kind.case) {
    case "startRun":
      return { case: "startRun", value: writeStartRun(kind.value) };
    case "endRun":
      return { case: "endRun", value: writeEndRun(kind.value) };
    case "undoRun":
      return { case: "undoRun", value: writeUndoRun(kind.value) };
    case "unknown":
      return { case: "unknown" };
  }
};

const writeRunRequest = (value: v1.RunRequest): RunRequestJson => ({
  kind: writeRunRequestKind(value.kind),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeEdit = (value: v1.Edit): EditJson => ({
  clientId: value.clientId,
  number: value.number,
  digest: base64(value.digest),
  changes: value.changes.map(writeChange),
  run: value.run,
  ...(value.request === undefined ? null : { request: writeRunRequest(value.request) }),
  countsIn: value.countsIn,
  madeIn: value.madeIn,
  madeAt: value.madeAt,
  random: base64(value.random),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeEditContent = (value: v1.EditContent): EditContentJson => ({
  changes: value.changes.map(writeChange),
  madeIn: value.madeIn,
  madeAt: value.madeAt,
  random: base64(value.random),
  run: value.run,
  ...(value.request === undefined ? null : { request: writeRunRequest(value.request) }),
  countsIn: value.countsIn,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeFieldSet = (value: v1.FieldSet): FieldSetJson => ({
  objectId: value.objectId,
  field: writeField(value.field),
  replaced: writeValue(value.replaced),
  replacedWriter: value.replacedWriter,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writePointSet = (value: v1.PointSet): PointSetJson => ({
  objectId: value.objectId,
  point: writePoint(value.point),
  replaced: writePoint(value.replaced),
  replacedWriter: value.replacedWriter,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeOrderSet = (value: v1.OrderSet): OrderSetJson => ({
  objectId: value.objectId,
  order: base64(value.order),
  replaced: base64(value.replaced),
  replacedWriter: value.replacedWriter,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeMoved = (value: v1.Moved): MovedJson => ({
  objectId: value.objectId,
  place: writePlace(value.place),
  point: writePoint(value.point),
  replacedPlace: writePlace(value.replacedPlace),
  replacedPlaceWriter: value.replacedPlaceWriter,
  replacedPoint: writePoint(value.replacedPoint),
  replacedPointWriter: value.replacedPointWriter,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeAncestor = (value: v1.Ancestor): AncestorJson => ({
  id: value.id,
  point: writePoint(value.point),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeDeleted = (value: v1.Deleted): DeletedJson => ({
  object: writeCanvasObject(value.object),
  ancestors: value.ancestors.map(writeAncestor),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeStoredChangeKind = (kind: v1.StoredChangeKind): StoredChangeKindJson => {
  switch (kind.case) {
    case "created":
      return { case: "created", value: writeCreate(kind.value) };
    case "fieldSet":
      return { case: "fieldSet", value: writeFieldSet(kind.value) };
    case "deleted":
      return { case: "deleted", value: writeDeleted(kind.value) };
    case "moved":
      return { case: "moved", value: writeMoved(kind.value) };
    case "pointSet":
      return { case: "pointSet", value: writePointSet(kind.value) };
    case "orderSet":
      return { case: "orderSet", value: writeOrderSet(kind.value) };
    case "unknown":
      return { case: "unknown" };
  }
};

const writeStoredChange = (value: v1.StoredChange): StoredChangeJson => ({
  kind: writeStoredChangeKind(value.kind),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeEntryKind = (kind: v1.EntryKind): EntryKindJson => {
  switch (kind.case) {
    case "edit":
      return { case: "edit", value: writeSavedEdit(kind.value) };
    case "runStarted":
      return { case: "runStarted", value: writeRunStarted(kind.value) };
    case "runEnded":
      return { case: "runEnded", value: writeRunEnded(kind.value) };
    case "undo":
      return { case: "undo", value: writeUndo(kind.value) };
    case "accessEnded":
      return { case: "accessEnded", value: writeAccessEnded(kind.value) };
    case "clientsForgotten":
      return { case: "clientsForgotten", value: writeClientsForgotten(kind.value) };
    case "unknown":
      return { case: "unknown" };
  }
};

const writeEntry = (value: v1.Entry): EntryJson => ({
  format: value.format,
  writers: value.writers.map(writeAuthor),
  savedAt: value.savedAt,
  kind: writeEntryKind(value.kind),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSavedEdit = (value: v1.SavedEdit): SavedEditJson => ({
  clientId: value.clientId,
  number: value.number,
  digest: base64(value.digest),
  changes: value.changes.map(writeStoredChange),
  oldestOpenEdit: value.oldestOpenEdit,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeRunStarted = (value: v1.RunStarted): RunStartedJson => ({
  clientId: value.clientId,
  number: value.number,
  digest: base64(value.digest),
  name: value.name,
  oldestOpenEdit: value.oldestOpenEdit,
  plannedObjects: value.plannedObjects,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeRunEnded = (value: v1.RunEnded): RunEndedJson => ({
  clientId: value.clientId,
  number: value.number,
  digest: base64(value.digest),
  run: value.run,
  oldestOpenEdit: value.oldestOpenEdit,
  reason: value.reason,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeFieldBack = (value: v1.FieldBack): FieldBackJson => ({
  name: value.name,
  ...(value.value === undefined ? null : { value: writeValue(value.value) }),
  writer: value.writer,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeKept = (value: v1.Kept): KeptJson => ({
  field: value.field,
  reason: value.reason,
  writer: value.writer,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeUndoneObject = (value: v1.UndoneObject): UndoneObjectJson => ({
  objectId: value.objectId,
  back: value.back.map(writeFieldBack),
  keptFields: value.keptFields.map(writeKept),
  ...(value.place === undefined ? null : { place: writePlace(value.place) }),
  placeStays: value.placeStays,
  placeWriter: value.placeWriter,
  ...(value.point === undefined ? null : { point: writePoint(value.point) }),
  pointStays: value.pointStays,
  pointWriter: value.pointWriter,
  objectStays: value.objectStays,
  objectWriter: value.objectWriter,
  removed: value.removed,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeReturned = (value: v1.Returned): ReturnedJson => ({
  object: writeCanvasObject(value.object),
  elsewhere: value.elsewhere,
  clamped: value.clamped,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeUndo = (value: v1.Undo): UndoJson => ({
  clientId: value.clientId,
  number: value.number,
  digest: base64(value.digest),
  run: value.run,
  oldestOpenEdit: value.oldestOpenEdit,
  objects: value.objects.map(writeUndoneObject),
  returned: value.returned.map(writeReturned),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeAccessEnded = (value: v1.AccessEnded): AccessEndedJson => ({
  personId: value.personId,
  endsRuns: value.endsRuns,
  requestId: base64(value.requestId),
  by: value.by,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeClientsForgotten = (value: v1.ClientsForgotten): ClientsForgottenJson => ({
  upTo: value.upTo,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeEntries = (value: v1.Entries): EntriesJson => ({
  after: value.after,
  entries: value.entries.map(base64),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSnapshotField = (value: v1.SnapshotField): SnapshotFieldJson => ({
  name: value.name,
  value: writeValue(value.value),
  writer: value.writer,
  position: value.position,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSnapshotObject = (value: v1.SnapshotObject): SnapshotObjectJson => ({
  id: value.id,
  type: value.type,
  fields: value.fields.map(writeSnapshotField),
  gonePosition: value.gonePosition,
  place: writePlace(value.place),
  placeWriter: value.placeWriter,
  placePosition: value.placePosition,
  point: writePoint(value.point),
  pointWriter: value.pointWriter,
  pointPosition: value.pointPosition,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSavedNumber = (value: v1.SavedNumber): SavedNumberJson => ({
  number: value.number,
  digest: base64(value.digest),
  position: value.position,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSnapshotClient = (value: v1.SnapshotClient): SnapshotClientJson => ({
  clientId: value.clientId,
  floor: value.floor,
  saved: value.saved.map(writeSavedNumber),
  lastSavedAt: value.lastSavedAt,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeEarlierField = (value: v1.EarlierField): EarlierFieldJson => ({
  name: value.name,
  ...(value.value === undefined ? null : { value: writeValue(value.value) }),
  writer: value.writer,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeEarlierMove = (value: v1.EarlierMove): EarlierMoveJson => ({
  place: writePlace(value.place),
  placeWriter: value.placeWriter,
  point: writePoint(value.point),
  pointWriter: value.pointWriter,
  movedAt: value.movedAt,
  movedChange: value.movedChange,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeEarlierOrder = (value: v1.EarlierOrder): EarlierOrderJson => ({
  order: base64(value.order),
  writer: value.writer,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeEarlierPoint = (value: v1.EarlierPoint): EarlierPointJson => ({
  ...(value.point === undefined ? null : { point: writePoint(value.point) }),
  writer: value.writer,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeMade = (value: v1.Made): MadeJson => ({
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeEarlierAncestors = (value: v1.EarlierAncestors): EarlierAncestorsJson => ({
  ancestors: value.ancestors.map(writeAncestor),
  deletedAt: value.deletedAt,
  deletedChange: value.deletedChange,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeEarlierKind = (kind: v1.EarlierKind): EarlierKindJson => {
  switch (kind.case) {
    case "made":
      return { case: "made", value: writeMade(kind.value) };
    case "object":
      return { case: "object", value: writeCanvasObject(kind.value) };
    case "ancestors":
      return { case: "ancestors", value: writeEarlierAncestors(kind.value) };
    case "move":
      return { case: "move", value: writeEarlierMove(kind.value) };
    case "order":
      return { case: "order", value: writeEarlierOrder(kind.value) };
    case "point":
      return { case: "point", value: writeEarlierPoint(kind.value) };
    case "field":
      return { case: "field", value: writeEarlierField(kind.value) };
    case "unknown":
      return { case: "unknown" };
  }
};

const writeEarlier = (value: v1.Earlier): EarlierJson => ({
  objectId: value.objectId,
  kind: writeEarlierKind(value.kind),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSnapshotRun = (value: v1.SnapshotRun): SnapshotRunJson => ({
  author: value.author,
  stage: value.stage,
  closedAt: value.closedAt,
  tooOld: value.tooOld,
  earlier: value.earlier.map(writeEarlier),
  undoSize: value.undoSize,
  undoItems: value.undoItems,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeLastStop = (value: v1.LastStop): LastStopJson => ({
  agentId: value.agentId,
  personId: value.personId,
  position: value.position,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeAccessEnd = (value: v1.AccessEnd): AccessEndJson => ({
  personId: value.personId,
  position: value.position,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSnapshotPart = (value: v1.SnapshotPart): SnapshotPartJson => ({
  format: value.format,
  position: value.position,
  number: value.number,
  more: value.more,
  writers: value.writers.map(writeAuthor),
  objects: value.objects.map(writeSnapshotObject),
  deletedIds: value.deletedIds,
  clients: value.clients.map(writeSnapshotClient),
  runs: value.runs.map(writeSnapshotRun),
  forgottenRun: value.forgottenRun,
  lastStops: value.lastStops.map(writeLastStop),
  accessEnds: value.accessEnds.map(writeAccessEnd),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeSaved = (value: v1.Saved): SavedJson => ({
  position: value.position,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeForgotten = (value: v1.Forgotten): ForgottenJson => ({
  upTo: value.upTo,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeCannotTell = (value: v1.CannotTell): CannotTellJson => ({
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeRefused = (value: v1.Refused): RefusedJson => ({
  reason: value.reason,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeUndone = (value: v1.Undone): UndoneJson => ({
  position: value.position,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeAnswerOutcome = (kind: v1.AnswerOutcome): AnswerOutcomeJson => {
  switch (kind.case) {
    case "saved":
      return { case: "saved", value: writeSaved(kind.value) };
    case "refused":
      return { case: "refused", value: writeRefused(kind.value) };
    case "forgotten":
      return { case: "forgotten", value: writeForgotten(kind.value) };
    case "undone":
      return { case: "undone", value: writeUndone(kind.value) };
    case "cannotTell":
      return { case: "cannotTell", value: writeCannotTell(kind.value) };
    case "unknown":
      return { case: "unknown" };
  }
};

const writeAnswer = (value: v1.Answer): AnswerJson => ({
  clientId: value.clientId,
  editNumber: value.editNumber,
  outcome: writeAnswerOutcome(value.outcome),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeQuestion = (value: v1.Question): QuestionJson => ({
  editNumber: value.editNumber,
  digest: base64(value.digest),
  madeIn: value.madeIn,
  madeAt: value.madeAt,
  random: base64(value.random),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeNotInLog = (value: v1.NotInLog): NotInLogJson => ({
  upTo: value.upTo,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeFoundOutcome = (kind: v1.FoundOutcome): FoundOutcomeJson => {
  switch (kind.case) {
    case "saved":
      return { case: "saved", value: writeSaved(kind.value) };
    case "notInLog":
      return { case: "notInLog", value: writeNotInLog(kind.value) };
    case "cannotTell":
      return { case: "cannotTell", value: writeCannotTell(kind.value) };
    case "refused":
      return { case: "refused", value: writeRefused(kind.value) };
    case "unknown":
      return { case: "unknown" };
  }
};

const writeFound = (value: v1.Found): FoundJson => ({
  editNumber: value.editNumber,
  random: base64(value.random),
  outcome: writeFoundOutcome(value.outcome),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeHello = (value: v1.Hello): HelloJson => ({
  protocol: value.protocol,
  clientId: value.clientId,
  historyId: value.historyId,
  position: value.position,
  page: base64(value.page),
  pass: value.pass,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeNewPass = (value: v1.NewPass): NewPassJson => ({
  pass: value.pass,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeDragPreview = (value: v1.DragPreview): DragPreviewJson => ({
  objectId: value.objectId,
  fields: value.fields.map(writeField),
  nextEdit: value.nextEdit,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeMark = (value: v1.Mark): MarkJson => ({
  bytes: base64(value.bytes),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writePing = (value: v1.Ping): PingJson => ({
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeHold = (value: v1.Hold): HoldJson => ({
  grab: value.grab,
  objectIds: value.objectIds,
  over: value.over,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeClientMessageKind = (kind: v1.ClientMessageKind): ClientMessageKindJson => {
  switch (kind.case) {
    case "hello":
      return { case: "hello", value: writeHello(kind.value) };
    case "edit":
      return { case: "edit", value: writeEdit(kind.value) };
    case "drag":
      return { case: "drag", value: writeDragPreview(kind.value) };
    case "ping":
      return { case: "ping", value: writePing(kind.value) };
    case "mark":
      return { case: "mark", value: writeMark(kind.value) };
    case "hold":
      return { case: "hold", value: writeHold(kind.value) };
    case "question":
      return { case: "question", value: writeQuestion(kind.value) };
    case "newPass":
      return { case: "newPass", value: writeNewPass(kind.value) };
    case "unknown":
      return { case: "unknown" };
  }
};

const writeClientMessage = (value: v1.ClientMessage): ClientMessageJson => ({
  oldestOpenEdit: value.oldestOpenEdit,
  kind: writeClientMessageKind(value.kind),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeWelcome = (value: v1.Welcome): WelcomeJson => ({
  you: writeSender(value.you),
  clientId: value.clientId,
  historyId: value.historyId,
  position: value.position,
  unreadUpTo: value.unreadUpTo,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writePeerDrag = (value: v1.PeerDrag): PeerDragJson => ({
  sender: writeSender(value.sender),
  clientId: value.clientId,
  drag: writeDragPreview(value.drag),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeDragsOver = (value: v1.DragsOver): DragsOverJson => ({
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeEntryPart = (value: v1.EntryPart): EntryPartJson => ({
  position: value.position,
  offset: value.offset,
  size: value.size,
  bytes: base64(value.bytes),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeReconnect = (value: v1.Reconnect): ReconnectJson => ({
  reason: value.reason,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeHoldGranted = (value: v1.HoldGranted): HoldGrantedJson => ({
  grab: value.grab,
  lifeMs: value.lifeMs,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writePassWanted = (value: v1.PassWanted): PassWantedJson => ({
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeRights = (value: v1.Rights): RightsJson => ({
  canView: value.canView,
  canComment: value.canComment,
  canSuggest: value.canSuggest,
  canEdit: value.canEdit,
  canApprove: value.canApprove,
  canExport: value.canExport,
  canAdmin: value.canAdmin,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeRefusedHeld = (value: v1.RefusedHeld): RefusedHeldJson => ({
  clientId: value.clientId,
  editNumber: value.editNumber,
  held: value.held.map(writeHeld),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeHeld = (value: v1.Held): HeldJson => ({
  objectId: value.objectId,
  holder: writeSender(value.holder),
  leftMs: value.leftMs,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writePong = (value: v1.Pong): PongJson => ({
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeLater = (value: v1.Later): LaterJson => ({
  editNumber: value.editNumber,
  reason: value.reason,
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeCompressed = (value: v1.Compressed): CompressedJson => ({
  size: value.size,
  deflate: base64(value.deflate),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

const writeServerMessageKind = (kind: v1.ServerMessageKind): ServerMessageKindJson => {
  switch (kind.case) {
    case "welcome":
      return { case: "welcome", value: writeWelcome(kind.value) };
    case "entries":
      return { case: "entries", value: writeEntries(kind.value) };
    case "answer":
      return { case: "answer", value: writeAnswer(kind.value) };
    case "reconnect":
      return { case: "reconnect", value: writeReconnect(kind.value) };
    case "drag":
      return { case: "drag", value: writePeerDrag(kind.value) };
    case "compressed":
      return { case: "compressed", value: writeCompressed(kind.value) };
    case "pong":
      return { case: "pong", value: writePong(kind.value) };
    case "later":
      return { case: "later", value: writeLater(kind.value) };
    case "part":
      return { case: "part", value: writeEntryPart(kind.value) };
    case "dragsOver":
      return { case: "dragsOver", value: writeDragsOver(kind.value) };
    case "mark":
      return { case: "mark", value: writeMark(kind.value) };
    case "holdGranted":
      return { case: "holdGranted", value: writeHoldGranted(kind.value) };
    case "refusedHeld":
      return { case: "refusedHeld", value: writeRefusedHeld(kind.value) };
    case "found":
      return { case: "found", value: writeFound(kind.value) };
    case "passWanted":
      return { case: "passWanted", value: writePassWanted(kind.value) };
    case "rights":
      return { case: "rights", value: writeRights(kind.value) };
    case "unknown":
      return { case: "unknown" };
  }
};

const writeServerMessage = (value: v1.ServerMessage): ServerMessageJson => ({
  kind: writeServerMessageKind(value.kind),
  ...(value.unknown === undefined ? null : { unknown: base64(value.unknown) }),
});

/** Takes what `JSON.parse` gave. A refusal says why and where. */
export const readEditJson = (json: Json): ReadJson<v1.Edit> =>
  readJson(json, readEdit);

export const writeEditJson = (value: v1.Edit): WrittenJson<EditJson> =>
  writeJson(value, writeEdit, v1.encodeEdit);

/** Takes what `JSON.parse` gave. A refusal says why and where. */
export const readEditContentJson = (json: Json): ReadJson<v1.EditContent> =>
  readJson(json, readEditContent);

export const writeEditContentJson = (value: v1.EditContent): WrittenJson<EditContentJson> =>
  writeJson(value, writeEditContent, v1.encodeEditContent);

/** Takes what `JSON.parse` gave. A refusal says why and where. */
export const readEntryJson = (json: Json): ReadJson<v1.Entry> =>
  readJson(json, readEntry);

export const writeEntryJson = (value: v1.Entry): WrittenJson<EntryJson> =>
  writeJson(value, writeEntry, v1.encodeEntry);

/** Takes what `JSON.parse` gave. A refusal says why and where. */
export const readSnapshotPartJson = (json: Json): ReadJson<v1.SnapshotPart> =>
  readJson(json, readSnapshotPart);

export const writeSnapshotPartJson = (value: v1.SnapshotPart): WrittenJson<SnapshotPartJson> =>
  writeJson(value, writeSnapshotPart, v1.encodeSnapshotPart);

/** Takes what `JSON.parse` gave. A refusal says why and where. */
export const readClientMessageJson = (json: Json): ReadJson<v1.ClientMessage> =>
  readJson(json, readClientMessage);

export const writeClientMessageJson = (value: v1.ClientMessage): WrittenJson<ClientMessageJson> =>
  writeJson(value, writeClientMessage, v1.encodeClientMessage);

/** Takes what `JSON.parse` gave. A refusal says why and where. */
export const readServerMessageJson = (json: Json): ReadJson<v1.ServerMessage> =>
  readJson(json, readServerMessage);

export const writeServerMessageJson = (value: v1.ServerMessage): WrittenJson<ServerMessageJson> =>
  writeJson(value, writeServerMessage, v1.encodeServerMessage);
