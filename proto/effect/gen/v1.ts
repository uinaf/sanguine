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

/** The person or agent that an edit comes from. The server sets it, never the client. */
export interface AuthorJson {
  readonly id: string;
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
  readonly writer: AuthorJson;
  readonly unknown?: string;
}

/** An object as the canvas holds it. Fields are sorted by the bytes of their names. Its size limit holds for every edit and also for every entry that is loaded. */
export interface CanvasObjectJson {
  readonly id: string;
  readonly type: string;
  readonly fields: readonly StoredFieldJson[];
  readonly unknown?: string;
}

export interface CreateJson {
  readonly objectId: string;
  readonly type: string;
  readonly fields: readonly FieldJson[];
  readonly unknown?: string;
}

export interface SetFieldJson {
  readonly objectId: string;
  readonly field: FieldJson;
  readonly unknown?: string;
}

export interface DeleteJson {
  readonly objectId: string;
  readonly unknown?: string;
}

export type ChangeKindJson =
  | { readonly case: "create"; readonly value: CreateJson }
  | { readonly case: "setField"; readonly value: SetFieldJson }
  | { readonly case: "delete"; readonly value: DeleteJson }
  | { readonly case: "unknown" };

export interface ChangeJson {
  readonly kind: ChangeKindJson;
  readonly unknown?: string;
}

/** Saved as a whole or refused as a whole. The core refuses it with unknown_kind if has_unknown finds anything in it.  Its items are its changes and the fields of the objects that it creates. By the size formula in model/SPEC.md, an edit with more changes, fields or items than the limits here has an entry above max_size, so it could never be saved. The client's own codec refuses to write it. The client then tells the person that the change is too large and never adds it to the open edits. */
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
  /** Absent when nobody had written the field. */
  readonly replacedWriter?: AuthorJson;
  readonly unknown?: string;
}

export interface DeletedJson {
  readonly object: CanvasObjectJson;
  readonly unknown?: string;
}

export type StoredChangeKindJson =
  | { readonly case: "created"; readonly value: CreateJson }
  | { readonly case: "fieldSet"; readonly value: FieldSetJson }
  | { readonly case: "deleted"; readonly value: DeletedJson }
  | { readonly case: "unknown" };

export interface StoredChangeJson {
  /** No case means a change that this peer does not know. It must not apply the entry. */
  readonly kind: StoredChangeKindJson;
  readonly unknown?: string;
}

/** One line of the log. Entries carries its position. An unknown field in it has no meaning for this format, so the reader does not keep it. An unknown kind is BAD_ENTRY, and has_unknown_kind finds it.  Reading an entry takes at most three times its bytes and 1.5 KiB for each item, so any entry takes less than 32 MiB. */
export interface EntryJson {
  /** Version of the meaning of an entry. This file is 1. */
  readonly format: number;
  readonly author: AuthorJson;
  readonly clientId: string;
  readonly editNumber: number;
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
  /** 1 numberReused, 2 noChanges, 3 canvasFull, 4 objectDeleted, 5 objectExists, 6 objectMissing, 7 fieldTwice, 8 objectTooLarge, 9 editTooLarge, 10 unavailable, 11 tooLarge, 12 trapped, 13 unknownKind. */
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

/** An edit with what the host knows about its sender. */
export interface ProposalJson {
  readonly author: AuthorJson;
  readonly oldestOpenEdit: number;
  readonly edit: EditJson;
  readonly unknown?: string;
}

export interface DecideJson {
  readonly proposals: readonly ProposalJson[];
  readonly unknown?: string;
}

export interface StoredJson {
  /** The head that the open group reaches. */
  readonly head: number;
  readonly unknown?: string;
}

export interface DroppedJson {
  /** The head that the open group would have reached. */
  readonly head: number;
  /** 1 forget, 2 unavailable, 3 tooLarge. */
  readonly reason: number;
  readonly unknown?: string;
}

/** All open edits of one tab, to show and not to settle. Its size limit and the item limit of CoreInput are the limits on unsaved work in one tab: a client refuses a new local edit that would not fit here any more, and says so. */
export interface ShowOpenEditsJson {
  readonly proposals: readonly ProposalJson[];
  readonly unknown?: string;
}

/** Asks for one page of a copy. Page 0 starts a reading, also while another one goes on. While a page says more, the host asks for the next number of the same copy. Any other page number or copy is the fault READ_INTERRUPTED. Every input other than read ends the reading, also one that gives a fault, and so does a read that gives a fault.  All pages of one reading, put together in order, are the copy. Where the core cuts it is free, but a page that says more always goes on: it has an object, a deleted id, a client that was not there yet, or the next settled number of one. An object is never cut. An empty copy has one empty page. */
export interface ReadJson {
  /** 1 confirmed, 2 decided, 3 shown. */
  readonly copy: number;
  readonly page: number;
  readonly unknown?: string;
}

export type CoreInputKindJson =
  | { readonly case: "load"; readonly value: EntriesJson }
  | { readonly case: "decide"; readonly value: DecideJson }
  | { readonly case: "stored"; readonly value: StoredJson }
  | { readonly case: "dropped"; readonly value: DroppedJson }
  | { readonly case: "preview"; readonly value: ShowOpenEditsJson }
  | { readonly case: "read"; readonly value: ReadJson }
  | { readonly case: "unknown" };

/** The core answers UNREADABLE if has_unknown finds anything in it. That leaves out each Edit, which is refused alone, and the encoded entries.  Its items are the proposals and everything that counts for the edits in them, or the entries to load. Any edit fits alone. The host splits a group with more items and never refuses an edit for this.  Reading an input takes at most three times its bytes and 1 KiB for each item, so any input takes less than 196 MiB. That does not count what the core reads from the entries of a load.  A whole load takes less than 130 MiB, but only if the core frees each entry before it reads the next one. All entries at once can need more than 4 GiB. */
export interface CoreInputJson {
  readonly kind: CoreInputKindJson;
  readonly unknown?: string;
}

/** The core did what the input asked and has nothing to say, also after a Decide without proposals. */
export interface DoneJson {
  readonly unknown?: string;
}

/** Entries to store in one commit. The answers wait for Stored. */
export interface BatchJson {
  readonly expectedHead: number;
  /** Each item is an encoded Entry. */
  readonly entries: readonly string[];
  readonly unknown?: string;
}

/** Always has at least one answer. */
export interface ReleasedJson {
  readonly answers: readonly AnswerJson[];
  /** Absent when nothing new was confirmed. */
  readonly toSend?: EntriesJson;
  readonly unknown?: string;
}

export type SettledNumberOutcomeJson =
  | { readonly case: "saved"; readonly value: SavedJson }
  | { readonly case: "refused"; readonly value: RefusedJson }
  | { readonly case: "unknown" };

export interface SettledNumberJson {
  readonly number: number;
  readonly digest: string;
  readonly outcome: SettledNumberOutcomeJson;
  readonly unknown?: string;
}

export interface ClientRecordJson {
  readonly clientId: string;
  readonly floor: number;
  readonly settled: readonly SettledNumberJson[];
  readonly unknown?: string;
}

/** One page of the confirmed or the decided copy: the objects, then the deleted ids, then the clients, each in the order of model/SPEC.md. Every page has the head. A client whose settled numbers do not fit comes again on the next page, with the same floor and the numbers that follow. An object of the largest size always fits. */
export interface ViewJson {
  readonly head: number;
  readonly objects: readonly CanvasObjectJson[];
  readonly deletedIds: readonly string[];
  readonly clients: readonly ClientRecordJson[];
  readonly more: boolean;
  readonly unknown?: string;
}

/** One page of the shown copy. An object of the largest size always fits. */
export interface ShownJson {
  readonly objects: readonly CanvasObjectJson[];
  readonly more: boolean;
  readonly unknown?: string;
}

export type CoreOutputKindJson =
  | { readonly case: "done"; readonly value: DoneJson }
  | { readonly case: "toStore"; readonly value: BatchJson }
  | { readonly case: "released"; readonly value: ReleasedJson }
  | { readonly case: "view"; readonly value: ViewJson }
  | { readonly case: "shown"; readonly value: ShownJson }
  /** 1 batchOpen, 2 wrongPosition, 3 badEntry, 4 noBatch, 5 wrongHead, 6 unreadable, 7 readInterrupted. */
  | { readonly case: "fault"; readonly value: number }
  | { readonly case: "unknown" };

export interface CoreOutputJson {
  readonly kind: CoreOutputKindJson;
  readonly unknown?: string;
}

export interface HelloJson {
  /** The protocol that the client speaks. This file is 1. */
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

export type ClientMessageKindJson =
  | { readonly case: "hello"; readonly value: HelloJson }
  | { readonly case: "edit"; readonly value: EditJson }
  | { readonly case: "drag"; readonly value: DragPreviewJson }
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

/** The person or agent that an edit comes from. The server sets it, never the client. */
export type Author = v1.Author;

/** The person or agent that an edit comes from. The server sets it, never the client. */
export const Author: Schema.Codec<v1.Author, AuthorJson> = message("Author", {
  id: text(1, 128),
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
  writer: Author,
});

/** An object as the canvas holds it. Fields are sorted by the bytes of their names. Its size limit holds for every edit and also for every entry that is loaded. */
export type CanvasObject = v1.CanvasObject;

/** An object as the canvas holds it. Fields are sorted by the bytes of their names. Its size limit holds for every edit and also for every entry that is loaded. */
export const CanvasObject: Schema.Codec<v1.CanvasObject, CanvasObjectJson> = message("CanvasObject", {
  id: text(1, 64),
  type: text(1, 64),
  fields: list(StoredField, 1015),
});

export type Create = v1.Create;

export const Create: Schema.Codec<v1.Create, CreateJson> = message("Create", {
  objectId: text(1, 64),
  type: text(1, 64),
  fields: list(Field, 1015),
});

export type SetField = v1.SetField;

export const SetField: Schema.Codec<v1.SetField, SetFieldJson> = message("SetField", {
  objectId: text(1, 64),
  field: Field,
});

export type Delete = v1.Delete;

export const Delete: Schema.Codec<v1.Delete, DeleteJson> = message("Delete", {
  objectId: text(1, 64),
});

export type Change = v1.Change;

export const Change: Schema.Codec<v1.Change, ChangeJson> = message("Change", {
  kind: Schema.Union([
    option("create", Create),
    option("setField", SetField),
    option("delete", Delete),
    noOption,
  ]),
});

/** Saved as a whole or refused as a whole. The core refuses it with unknown_kind if has_unknown finds anything in it.  Its items are its changes and the fields of the objects that it creates. By the size formula in model/SPEC.md, an edit with more changes, fields or items than the limits here has an entry above max_size, so it could never be saved. The client's own codec refuses to write it. The client then tells the person that the change is too large and never adds it to the open edits. */
export type Edit = v1.Edit;

/** Saved as a whole or refused as a whole. The core refuses it with unknown_kind if has_unknown finds anything in it.  Its items are its changes and the fields of the objects that it creates. By the size formula in model/SPEC.md, an edit with more changes, fields or items than the limits here has an entry above max_size, so it could never be saved. The client's own codec refuses to write it. The client then tells the person that the change is too large and never adds it to the open edits. */
export const Edit: Schema.Codec<v1.Edit, EditJson> = message("Edit", {
  clientId: text(1, 64),
  number: whole(1, 9007199254740991),
  digest: bytes(32, 32),
  changes: list(Change, 4060),
}).check(fits(v1.encodeEdit));

/** What the client hashes for the digest of an edit. It is never sent. */
export type EditContent = v1.EditContent;

/** What the client hashes for the digest of an edit. It is never sent. */
export const EditContent: Schema.Codec<v1.EditContent, EditContentJson> = message("EditContent", {
  changes: list(Change, 4060),
}).check(fits(v1.encodeEditContent));

export type FieldSet = v1.FieldSet;

export const FieldSet: Schema.Codec<v1.FieldSet, FieldSetJson> = message("FieldSet", {
  objectId: text(1, 64),
  field: Field,
  replaced: Value,
  replacedWriter: maybe(Author),
});

export type Deleted = v1.Deleted;

export const Deleted: Schema.Codec<v1.Deleted, DeletedJson> = message("Deleted", {
  object: CanvasObject,
});

export type StoredChange = v1.StoredChange;

export const StoredChange: Schema.Codec<v1.StoredChange, StoredChangeJson> = message("StoredChange", {
  kind: Schema.Union([
    option("created", Create),
    option("fieldSet", FieldSet),
    option("deleted", Deleted),
    noOption,
  ]),
});

/** One line of the log. Entries carries its position. An unknown field in it has no meaning for this format, so the reader does not keep it. An unknown kind is BAD_ENTRY, and has_unknown_kind finds it.  Reading an entry takes at most three times its bytes and 1.5 KiB for each item, so any entry takes less than 32 MiB. */
export type Entry = v1.Entry;

/** One line of the log. Entries carries its position. An unknown field in it has no meaning for this format, so the reader does not keep it. An unknown kind is BAD_ENTRY, and has_unknown_kind finds it.  Reading an entry takes at most three times its bytes and 1.5 KiB for each item, so any entry takes less than 32 MiB. */
export const Entry: Schema.Codec<v1.Entry, EntryJson> = message("Entry", {
  format: whole(1, 4294967295),
  author: Author,
  clientId: text(1, 64),
  editNumber: whole(1, 9007199254740991),
  digest: bytes(32, 32),
  changes: list(StoredChange, 4060),
}).check(fits(v1.encodeEntry));

/** Entries in order. The first one has position after + 1, and there are no gaps. Positions are not sent, so whoever packs rows of the journal must check first that they are consecutive. */
export type Entries = v1.Entries;

/** Entries in order. The first one has position after + 1, and there are no gaps. Positions are not sent, so whoever packs rows of the journal must check first that they are consecutive. */
export const Entries: Schema.Codec<v1.Entries, EntriesJson> = message("Entries", {
  after: whole(0, 9007199254740991),
  entries: list(bytes(1, 8388608), 10000),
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

/** An edit with what the host knows about its sender. */
export type Proposal = v1.Proposal;

/** An edit with what the host knows about its sender. */
export const Proposal: Schema.Codec<v1.Proposal, ProposalJson> = message("Proposal", {
  author: Author,
  oldestOpenEdit: whole(1, 9007199254740991),
  edit: Edit,
});

export type Decide = v1.Decide;

export const Decide: Schema.Codec<v1.Decide, DecideJson> = message("Decide", {
  proposals: list(Proposal, 256),
});

export type Stored = v1.Stored;

export const Stored: Schema.Codec<v1.Stored, StoredJson> = message("Stored", {
  head: whole(1, 9007199254740991),
});

export type Dropped = v1.Dropped;

export const Dropped: Schema.Codec<v1.Dropped, DroppedJson> = message("Dropped", {
  head: whole(1, 9007199254740991),
  reason: whole(1, 2147483647),
});

/** All open edits of one tab, to show and not to settle. Its size limit and the item limit of CoreInput are the limits on unsaved work in one tab: a client refuses a new local edit that would not fit here any more, and says so. */
export type ShowOpenEdits = v1.ShowOpenEdits;

/** All open edits of one tab, to show and not to settle. Its size limit and the item limit of CoreInput are the limits on unsaved work in one tab: a client refuses a new local edit that would not fit here any more, and says so. */
export const ShowOpenEdits: Schema.Codec<v1.ShowOpenEdits, ShowOpenEditsJson> = message("ShowOpenEdits", {
  proposals: list(Proposal, 100000),
});

/** Asks for one page of a copy. Page 0 starts a reading, also while another one goes on. While a page says more, the host asks for the next number of the same copy. Any other page number or copy is the fault READ_INTERRUPTED. Every input other than read ends the reading, also one that gives a fault, and so does a read that gives a fault.  All pages of one reading, put together in order, are the copy. Where the core cuts it is free, but a page that says more always goes on: it has an object, a deleted id, a client that was not there yet, or the next settled number of one. An object is never cut. An empty copy has one empty page. */
export type Read = v1.Read;

/** Asks for one page of a copy. Page 0 starts a reading, also while another one goes on. While a page says more, the host asks for the next number of the same copy. Any other page number or copy is the fault READ_INTERRUPTED. Every input other than read ends the reading, also one that gives a fault, and so does a read that gives a fault.  All pages of one reading, put together in order, are the copy. Where the core cuts it is free, but a page that says more always goes on: it has an object, a deleted id, a client that was not there yet, or the next settled number of one. An object is never cut. An empty copy has one empty page. */
export const Read: Schema.Codec<v1.Read, ReadJson> = message("Read", {
  copy: whole(1, 2147483647),
  page: whole(0, 4294967295),
});

/** The core answers UNREADABLE if has_unknown finds anything in it. That leaves out each Edit, which is refused alone, and the encoded entries.  Its items are the proposals and everything that counts for the edits in them, or the entries to load. Any edit fits alone. The host splits a group with more items and never refuses an edit for this.  Reading an input takes at most three times its bytes and 1 KiB for each item, so any input takes less than 196 MiB. That does not count what the core reads from the entries of a load.  A whole load takes less than 130 MiB, but only if the core frees each entry before it reads the next one. All entries at once can need more than 4 GiB. */
export type CoreInput = v1.CoreInput;

/** The core answers UNREADABLE if has_unknown finds anything in it. That leaves out each Edit, which is refused alone, and the encoded entries.  Its items are the proposals and everything that counts for the edits in them, or the entries to load. Any edit fits alone. The host splits a group with more items and never refuses an edit for this.  Reading an input takes at most three times its bytes and 1 KiB for each item, so any input takes less than 196 MiB. That does not count what the core reads from the entries of a load.  A whole load takes less than 130 MiB, but only if the core frees each entry before it reads the next one. All entries at once can need more than 4 GiB. */
export const CoreInput: Schema.Codec<v1.CoreInput, CoreInputJson> = message("CoreInput", {
  kind: Schema.Union([
    option("load", Entries),
    option("decide", Decide),
    option("stored", Stored),
    option("dropped", Dropped),
    option("preview", ShowOpenEdits),
    option("read", Read),
    noOption,
  ]),
}).check(fits(v1.encodeCoreInput));

/** The core did what the input asked and has nothing to say, also after a Decide without proposals. */
export type Done = v1.Done;

/** The core did what the input asked and has nothing to say, also after a Decide without proposals. */
export const Done: Schema.Codec<v1.Done, DoneJson> = message("Done", {});

/** Entries to store in one commit. The answers wait for Stored. */
export type Batch = v1.Batch;

/** Entries to store in one commit. The answers wait for Stored. */
export const Batch: Schema.Codec<v1.Batch, BatchJson> = message("Batch", {
  expectedHead: whole(0, 9007199254740991),
  entries: list(bytes(1, 8388608), 256),
});

/** Always has at least one answer. */
export type Released = v1.Released;

/** Always has at least one answer. */
export const Released: Schema.Codec<v1.Released, ReleasedJson> = message("Released", {
  answers: list(Answer, 256),
  toSend: maybe(Entries),
});

export type SettledNumber = v1.SettledNumber;

export const SettledNumber: Schema.Codec<v1.SettledNumber, SettledNumberJson> = message("SettledNumber", {
  number: whole(1, 9007199254740991),
  digest: bytes(32, 32),
  outcome: Schema.Union([
    option("saved", Saved),
    option("refused", Refused),
    noOption,
  ]),
});

export type ClientRecord = v1.ClientRecord;

export const ClientRecord: Schema.Codec<v1.ClientRecord, ClientRecordJson> = message("ClientRecord", {
  clientId: text(1, 64),
  floor: whole(1, 9007199254740991),
  settled: list(SettledNumber, 1000000),
});

/** One page of the confirmed or the decided copy: the objects, then the deleted ids, then the clients, each in the order of model/SPEC.md. Every page has the head. A client whose settled numbers do not fit comes again on the next page, with the same floor and the numbers that follow. An object of the largest size always fits. */
export type View = v1.View;

/** One page of the confirmed or the decided copy: the objects, then the deleted ids, then the clients, each in the order of model/SPEC.md. Every page has the head. A client whose settled numbers do not fit comes again on the next page, with the same floor and the numbers that follow. An object of the largest size always fits. */
export const View: Schema.Codec<v1.View, ViewJson> = message("View", {
  head: whole(0, 9007199254740991),
  objects: list(CanvasObject, 1000000),
  deletedIds: list(text(1, 64), 2000000),
  clients: list(ClientRecord, 1000000),
  more: flag,
});

/** One page of the shown copy. An object of the largest size always fits. */
export type Shown = v1.Shown;

/** One page of the shown copy. An object of the largest size always fits. */
export const Shown: Schema.Codec<v1.Shown, ShownJson> = message("Shown", {
  objects: list(CanvasObject, 1000000),
  more: flag,
});

export type CoreOutput = v1.CoreOutput;

export const CoreOutput: Schema.Codec<v1.CoreOutput, CoreOutputJson> = message("CoreOutput", {
  kind: Schema.Union([
    option("done", Done),
    option("toStore", Batch),
    option("released", Released),
    option("view", View),
    option("shown", Shown),
    option("fault", whole(1, 2147483647)),
    noOption,
  ]),
}).check(fits(v1.encodeCoreOutput));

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
  fields: list(Field, 1015),
});

export type ClientMessage = v1.ClientMessage;

export const ClientMessage: Schema.Codec<v1.ClientMessage, ClientMessageJson> = message("ClientMessage", {
  oldestOpenEdit: whole(1, 9007199254740991),
  kind: Schema.Union([
    option("hello", Hello),
    option("edit", Edit),
    option("drag", DragPreview),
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
    noOption,
  ]),
}).check(fits(v1.encodeServerMessage));
