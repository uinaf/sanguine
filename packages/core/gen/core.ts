// Generated from proto/internal/core.proto by tools/schema. Do not edit.

import {
  decode,
  type Decoded,
  encode,
  type Encoded,
  type Ranges,
  type Reader,
  total,
  type Writer,
} from "@sanguine.build/proto/v1/parts";
import * as v1 from "@sanguine.build/proto/v1/parts";

const NO_BYTES = new Uint8Array(0);
const UNKNOWN_CASE = { case: "unknown" } as const;

/** Largest encoded sizes. The codec checks them. */
export const maxBytes = {
  showOpenEdits: 33554432,
  coreInput: 33555456,
  view: 4194304,
  shown: 4194304,
  changes: 4194304,
  accessEnds: 4194304,
  coreOutput: 301989888,
} as const;

/** Most items in all lists of one message, together. The codec checks them. */
export const maxItems = {
  coreInput: 100000,
} as const;

export const DropReason = {
  unspecified: 0,
  forget: 1,
  tooLarge: 2,
} as const;

/** Also holds numbers that a newer peer sends. */
export type DropReason = number;

export const isKnownDropReason = (value: number): value is (typeof DropReason)[keyof typeof DropReason] =>
  Number.isInteger(value) && value >= 0 && value < 3;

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
  /** The page or part does not follow the last one. See Read, ReadChanges, ReadAccessEnds, ReadSnapshot and ComparePart. */
  readInterrupted: 7,
  /** A part that cannot be read, has another format or something unknown, or does not fit the parts before it. */
  badPart: 8,
  /** The core has got a part of a snapshot, and not yet all of them. */
  opening: 9,
  /** The pass of an edit was signed before the access of its person ended. The host had to stop it (S9). */
  accessEnded: 10,
} as const;

/** Also holds numbers that a newer peer sends. */
export type Fault = number;

export const isKnownFault = (value: number): value is (typeof Fault)[keyof typeof Fault] =>
  Number.isInteger(value) && value >= 0 && value < 11;

/** An edit to decide, with what the host knows about its sender. */
export interface Proposal {
  readonly sender: v1.Sender;
  readonly oldestOpenEdit: number;
  readonly edit: v1.Edit;
  /** What the pass of the sender allows at this moment. For an agent, only what the pass allows both the agent and its person. A host that leaves it out can decide nothing. */
  readonly can: v1.Rights;
  /** The head of the canvas when that pass was signed (S13, S16). */
  readonly passPosition: number;
  readonly unknown?: Uint8Array | undefined;
}

/** An edit to show. A guess asks for no pass. */
export interface OpenEdit {
  readonly sender: v1.Sender;
  readonly oldestOpenEdit: number;
  readonly edit: v1.Edit;
  readonly unknown?: Uint8Array | undefined;
}

export interface Decide {
  readonly proposals: readonly Proposal[];
  /** For every entry of this group. The core copies it and never looks at it. */
  readonly savedAt: number;
  /** Every object that somebody holds at this moment, sorted by the bytes of the ids and each once. The core takes them as they are. */
  readonly heldIds: readonly string[];
  readonly unknown?: Uint8Array | undefined;
}

/** Ends every pass of a person that was signed before (S16). It makes one entry, alone in its group. */
export interface EndAccess {
  readonly personId: string;
  readonly endsRuns: boolean;
  readonly requestId: Uint8Array;
  readonly by: string;
  /** As in Decide. */
  readonly savedAt: number;
  readonly unknown?: Uint8Array | undefined;
}

/** Forgets every client whose newest saved edit is more than 24 hours older than this time (E10). It makes one entry, alone in its group, or none when nobody is that old. The core finds the position. */
export interface ForgetClients {
  /** As in Decide. */
  readonly savedAt: number;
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
  readonly proposals: readonly OpenEdit[];
  readonly unknown?: Uint8Array | undefined;
}

/** Asks for one page of a copy. While a page says more, the host asks for the next number of the same copy. Any other page number or copy is the fault READ_INTERRUPTED.  Read and ReadChanges share one reading at a time. Page 0 of either starts a new one, also while another one goes on. Everything other than its next page ends it, also an input that gives a fault.  All pages of one reading, put together in order, are the copy. Where the core cuts it is free, but a page that says more always goes on: it has an object, a deleted id, a client that was not there yet, or the next settled number of one. An object is never cut. An empty copy has one empty page. */
export interface Read {
  readonly copy: StateCopy;
  readonly page: number;
  readonly unknown?: Uint8Array | undefined;
}

/** Asks for one page of what changed in the shown copy, as Read does for a copy. While a page says more, the host asks for the next number with the same after. */
export interface ReadChanges {
  /** The number of the last answer that the host applied completely, or 0. */
  readonly after: number;
  readonly page: number;
  readonly unknown?: Uint8Array | undefined;
}

/** Asks for one page of everybody whose access was ended, as Read does for a copy. It shares one reading with Read and ReadChanges. */
export interface ReadAccessEnds {
  readonly page: number;
  readonly unknown?: Uint8Array | undefined;
}

/** Asks for one part of a snapshot. Part 0 begins one of the confirmed copy as it is now. Then the host asks for the next number while a part says more. Other inputs can come in between, and the snapshot does not change. Any other number is the fault READ_INTERRUPTED and ends the snapshot. */
export interface ReadSnapshot {
  readonly part: number;
  readonly unknown?: Uint8Array | undefined;
}

/** The host needs no more parts. The core lets go of what it kept for them. */
export interface StopSnapshot {
  readonly unknown?: Uint8Array | undefined;
}

/** Opens a new core from a snapshot, part by part. Until the last part fits, every other input is the fault OPENING. */
export interface LoadPart {
  readonly part: Uint8Array;
  readonly unknown?: Uint8Array | undefined;
}

/** Compares one part of a snapshot with the confirmed copy. It shares one reading with Read and ReadChanges. */
export interface ComparePart {
  readonly part: Uint8Array;
  readonly unknown?: Uint8Array | undefined;
}

export type CoreInputKind =
  | { readonly case: "load"; readonly value: v1.Entries }
  | { readonly case: "decide"; readonly value: Decide }
  | { readonly case: "stored"; readonly value: Stored }
  | { readonly case: "dropped"; readonly value: Dropped }
  | { readonly case: "preview"; readonly value: ShowOpenEdits }
  | { readonly case: "read"; readonly value: Read }
  | { readonly case: "changes"; readonly value: ReadChanges }
  | { readonly case: "snapshot"; readonly value: ReadSnapshot }
  | { readonly case: "stopSnapshot"; readonly value: StopSnapshot }
  | { readonly case: "loadPart"; readonly value: LoadPart }
  | { readonly case: "comparePart"; readonly value: ComparePart }
  | { readonly case: "endAccess"; readonly value: EndAccess }
  | { readonly case: "accessEnds"; readonly value: ReadAccessEnds }
  | { readonly case: "forgetClients"; readonly value: ForgetClients }
  | { readonly case: "unknown" };

/** The core answers UNREADABLE if has_unknown finds anything in it. That leaves out each Edit, which is refused alone, and the encoded entries and parts.  Its items are the proposals, everything that counts for the edits in them and the held ids, or the entries to load. Any edit fits alone, also with every held id. The host splits a group with more items and never refuses an edit for this.  Reading an input takes at most three times its bytes and 2.4 KiB for each item, so any input takes less than 324 MiB. That does not count what the core reads from the entries of a load.  A whole load takes less than 160 MiB, but only if the core frees each entry before it reads the next one. All entries at once can need more than 4 GiB. */
export interface CoreInput {
  readonly kind: CoreInputKind;
  readonly unknown?: Uint8Array | undefined;
}

/** The core did what the input asked and has nothing to say, also after a Decide without proposals. */
export interface Done {
  readonly unknown?: Uint8Array | undefined;
}

/** Whether an edit that the group took has a new entry. This is no answer: the answers wait for Stored. */
export interface Decided {
  readonly clientId: string;
  readonly editNumber: number;
  /** The position of its new entry. 0 when it has none: it was refused, forgotten, undone or saved before. */
  readonly position: number;
  readonly unknown?: Uint8Array | undefined;
}

/** Entries to store in one commit. The answers wait for Stored. */
export interface Batch {
  readonly expectedHead: number;
  /** Each item is an encoded Entry. */
  readonly entries: readonly Uint8Array[];
  /** One for each edit that the group took, in its order. They are the first proposals of the Decide, and at least one. None after EndAccess and ForgetClients. The host sends the others again: section 3 of model/SPEC.md says when a group ends early. */
  readonly decided: readonly Decided[];
  readonly unknown?: Uint8Array | undefined;
}

/** Has at least one answer, except when the entry of EndAccess or ForgetClients was stored. For a Decide without entries, there is one for each edit that the group took, as in Batch. */
export interface Released {
  readonly answers: readonly v1.Answer[];
  /** Absent when nothing new was confirmed. */
  readonly toSend?: v1.Entries | undefined;
  readonly unknown?: Uint8Array | undefined;
}

/** What the confirmed copy already knows about the open edits of a preview. Always has at least one answer: a preview with none gives Done. */
export interface Known {
  readonly answers: readonly v1.Answer[];
  readonly unknown?: Uint8Array | undefined;
}

export type SettledNumberOutcome =
  | { readonly case: "saved"; readonly value: v1.Saved }
  | { readonly case: "refused"; readonly value: v1.Refused }
  | { readonly case: "undone"; readonly value: v1.Undone }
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
  readonly objects: readonly v1.CanvasObject[];
  readonly deletedIds: readonly string[];
  readonly clients: readonly ClientRecord[];
  readonly more: boolean;
  /** The writers of the objects on this page, each once, in the order of the first use. */
  readonly writers: readonly v1.Author[];
  readonly unknown?: Uint8Array | undefined;
}

/** One page of the shown copy. An object of the largest size always fits. */
export interface Shown {
  readonly objects: readonly v1.CanvasObject[];
  readonly more: boolean;
  /** As in View. */
  readonly writers: readonly v1.Author[];
  readonly unknown?: Uint8Array | undefined;
}

/** One page of what changed in the shown copy: the objects, then the ids of objects that are not there any more, each in the order of model/SPEC.md. Every page has the same number and the same whole. Where the core cuts it is free, but it never cuts an object. A page that says more always goes on: the next one starts where it ended. No page is empty except the only page of an answer without changes. An object of the largest size always fits. */
export interface Changes {
  readonly number: number;
  /** The answer has every object, and replaces what the host has. */
  readonly whole: boolean;
  readonly objects: readonly v1.CanvasObject[];
  /** The core keeps at most this many listed ids. Above that it forgets them, and the next answer is whole. */
  readonly removedIds: readonly string[];
  readonly more: boolean;
  /** As in View. */
  readonly writers: readonly v1.Author[];
  readonly unknown?: Uint8Array | undefined;
}

export interface Part {
  readonly part: Uint8Array;
  /** The same as in the part, so that the host never has to read it. */
  readonly more: boolean;
  readonly unknown?: Uint8Array | undefined;
}

export interface Compared {
  /** False when anything in this part is different, or missing before it. */
  readonly equal: boolean;
  /** The same as in the part, also when it is not equal. Without it, a host cannot see that the last parts are missing, because all parts before them are equal. */
  readonly more: boolean;
  readonly unknown?: Uint8Array | undefined;
}

/** One page of the confirmed copy: everybody whose access was ended, each once, sorted by the bytes of the ids. Where the core cuts is free, but a page that says more has somebody. */
export interface AccessEnds {
  readonly ends: readonly v1.AccessEnd[];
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
  | { readonly case: "known"; readonly value: Known }
  | { readonly case: "changes"; readonly value: Changes }
  | { readonly case: "part"; readonly value: Part }
  | { readonly case: "compared"; readonly value: Compared }
  | { readonly case: "accessEnds"; readonly value: AccessEnds }
  | { readonly case: "unknown" };

export interface CoreOutput {
  readonly kind: CoreOutputKind;
  readonly unknown?: Uint8Array | undefined;
}

export const readProposal = (reader: Reader, end: number): Proposal => {
  let sender: v1.Sender | undefined = undefined;
  let oldestOpenEdit: number = 0;
  let edit: v1.Edit | undefined = undefined;
  let can: v1.Rights | undefined = undefined;
  let passPosition: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        sender = v1.readSender(reader, reader.message(end, 9007199254740991));
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        oldestOpenEdit = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        edit = v1.readEdit(reader, reader.message(end, 1048576));
        break;
      case 34:
        seen = reader.once(seen, 16, 16, start);
        can = v1.readRights(reader, reader.message(end, 9007199254740991));
        break;
      case 40:
        seen = reader.once(seen, 32, 32, start);
        passPosition = reader.unsigned(end, 0, 9007199254740991);
        break;
      default:
        reader.skip(key, 62, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 4) !== 4) return reader.stop("missing", end);
  if (sender === undefined) return reader.stop("missing", end);
  if (edit === undefined) return reader.stop("missing", end);
  if (can === undefined) return reader.stop("missing", end);

  return { sender, oldestOpenEdit, edit, can, passPosition, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeProposal = (writer: Writer, value: Proposal): void => {
  writer.unknown(value.unknown, 62, "Proposal.unknown");
  if (value.passPosition !== 0) {
    writer.unsigned(40, value.passPosition, 0, 9007199254740991, "Proposal.passPosition");
  }
  {
    const before = writer.used;
    v1.writeRights(writer, value.can);
    writer.message(34, before);
  }
  {
    const before = writer.used;
    const outer = writer.narrow(1048576, "too_long", "Proposal.edit");
    v1.writeEdit(writer, value.edit);
    writer.widen(outer);
    writer.message(26, before);
  }
  {
    writer.unsigned(16, value.oldestOpenEdit, 1, 9007199254740991, "Proposal.oldestOpenEdit");
  }
  {
    const before = writer.used;
    v1.writeSender(writer, value.sender);
    writer.message(10, before);
  }
};

export const readOpenEdit = (reader: Reader, end: number): OpenEdit => {
  let sender: v1.Sender | undefined = undefined;
  let oldestOpenEdit: number = 0;
  let edit: v1.Edit | undefined = undefined;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        sender = v1.readSender(reader, reader.message(end, 9007199254740991));
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        oldestOpenEdit = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 26:
        seen = reader.once(seen, 8, 8, start);
        edit = v1.readEdit(reader, reader.message(end, 1048576));
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 4) !== 4) return reader.stop("missing", end);
  if (sender === undefined) return reader.stop("missing", end);
  if (edit === undefined) return reader.stop("missing", end);

  return { sender, oldestOpenEdit, edit, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeOpenEdit = (writer: Writer, value: OpenEdit): void => {
  writer.unknown(value.unknown, 14, "OpenEdit.unknown");
  {
    const before = writer.used;
    const outer = writer.narrow(1048576, "too_long", "OpenEdit.edit");
    v1.writeEdit(writer, value.edit);
    writer.widen(outer);
    writer.message(26, before);
  }
  {
    writer.unsigned(16, value.oldestOpenEdit, 1, 9007199254740991, "OpenEdit.oldestOpenEdit");
  }
  {
    const before = writer.used;
    v1.writeSender(writer, value.sender);
    writer.message(10, before);
  }
};

export const readDecide = (reader: Reader, end: number): Decide => {
  const proposals: Proposal[] = [];
  let savedAt: number = 0;
  const heldIds: string[] = [];
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(proposals.length, 256, start);
        proposals.push(readProposal(reader, reader.message(end, 9007199254740991)));
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        savedAt = reader.unsigned(end, 1, 9007199254740991);
        break;
      case 26:
        reader.room(heldIds.length, 10000, start);
        heldIds.push(reader.text(end, 1, 64));
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 4) !== 4) return reader.stop("missing", end);

  return { proposals, savedAt, heldIds, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeDecide = (writer: Writer, value: Decide): void => {
  writer.unknown(value.unknown, 14, "Decide.unknown");
  writer.count(value.heldIds.length, 10000, "Decide.heldIds");

  for (let index = value.heldIds.length - 1; index >= 0; index -= 1) {
    const item = value.heldIds[index];

    if (item !== undefined) {
      writer.text(26, item, 1, 64, "Decide.heldIds");
    }
  }
  {
    writer.unsigned(16, value.savedAt, 1, 9007199254740991, "Decide.savedAt");
  }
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

export const readEndAccess = (reader: Reader, end: number): EndAccess => {
  let personId: string = "";
  let endsRuns: boolean = false;
  let requestId: Uint8Array = NO_BYTES;
  let by: string = "";
  let savedAt: number = 0;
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
      case 40:
        seen = reader.once(seen, 32, 32, start);
        savedAt = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 62, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 42) !== 42) return reader.stop("missing", end);

  return { personId, endsRuns, requestId, by, savedAt, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeEndAccess = (writer: Writer, value: EndAccess): void => {
  writer.unknown(value.unknown, 62, "EndAccess.unknown");
  {
    writer.unsigned(40, value.savedAt, 1, 9007199254740991, "EndAccess.savedAt");
  }
  if (value.by.length > 0) {
    writer.text(34, value.by, 0, 64, "EndAccess.by");
  }
  {
    writer.bytes(26, value.requestId, 16, 16, "EndAccess.requestId");
  }
  if (value.endsRuns) {
    writer.flag(16, value.endsRuns);
  }
  {
    writer.text(10, value.personId, 1, 64, "EndAccess.personId");
  }
};

export const readForgetClients = (reader: Reader, end: number): ForgetClients => {
  let savedAt: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        savedAt = reader.unsigned(end, 1, 9007199254740991);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { savedAt, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeForgetClients = (writer: Writer, value: ForgetClients): void => {
  writer.unknown(value.unknown, 2, "ForgetClients.unknown");
  {
    writer.unsigned(8, value.savedAt, 1, 9007199254740991, "ForgetClients.savedAt");
  }
};

export const readStored = (reader: Reader, end: number): Stored => {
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

export const writeStored = (writer: Writer, value: Stored): void => {
  writer.unknown(value.unknown, 2, "Stored.unknown");
  {
    writer.unsigned(8, value.head, 1, 9007199254740991, "Stored.head");
  }
};

export const readDropped = (reader: Reader, end: number): Dropped => {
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

export const writeDropped = (writer: Writer, value: Dropped): void => {
  writer.unknown(value.unknown, 6, "Dropped.unknown");
  {
    writer.unsigned(16, value.reason, 1, 2147483647, "Dropped.reason");
  }
  {
    writer.unsigned(8, value.head, 1, 9007199254740991, "Dropped.head");
  }
};

export const readShowOpenEdits = (reader: Reader, end: number): ShowOpenEdits => {
  const proposals: OpenEdit[] = [];
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(proposals.length, 100000, start);
        proposals.push(readOpenEdit(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { proposals, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeShowOpenEdits = (writer: Writer, value: ShowOpenEdits): void => {
  writer.unknown(value.unknown, 2, "ShowOpenEdits.unknown");
  writer.count(value.proposals.length, 100000, "ShowOpenEdits.proposals");

  for (let index = value.proposals.length - 1; index >= 0; index -= 1) {
    const item = value.proposals[index];

    if (item !== undefined) {
      const before = writer.used;
      writeOpenEdit(writer, item);
      writer.message(10, before);
    }
  }
};

export const readRead = (reader: Reader, end: number): Read => {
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

export const writeRead = (writer: Writer, value: Read): void => {
  writer.unknown(value.unknown, 6, "Read.unknown");
  if (value.page !== 0) {
    writer.unsigned(16, value.page, 0, 4294967295, "Read.page");
  }
  {
    writer.unsigned(8, value.copy, 1, 2147483647, "Read.copy");
  }
};

export const readReadChanges = (reader: Reader, end: number): ReadChanges => {
  let after: number = 0;
  let page: number = 0;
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
      case 16:
        seen = reader.once(seen, 4, 4, start);
        page = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { after, page, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeReadChanges = (writer: Writer, value: ReadChanges): void => {
  writer.unknown(value.unknown, 6, "ReadChanges.unknown");
  if (value.page !== 0) {
    writer.unsigned(16, value.page, 0, 4294967295, "ReadChanges.page");
  }
  if (value.after !== 0) {
    writer.unsigned(8, value.after, 0, 9007199254740991, "ReadChanges.after");
  }
};

export const readReadAccessEnds = (reader: Reader, end: number): ReadAccessEnds => {
  let page: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        page = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { page, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeReadAccessEnds = (writer: Writer, value: ReadAccessEnds): void => {
  writer.unknown(value.unknown, 2, "ReadAccessEnds.unknown");
  if (value.page !== 0) {
    writer.unsigned(8, value.page, 0, 4294967295, "ReadAccessEnds.page");
  }
};

export const readReadSnapshot = (reader: Reader, end: number): ReadSnapshot => {
  let part: number = 0;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        part = reader.unsigned(end, 0, 4294967295);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { part, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeReadSnapshot = (writer: Writer, value: ReadSnapshot): void => {
  writer.unknown(value.unknown, 2, "ReadSnapshot.unknown");
  if (value.part !== 0) {
    writer.unsigned(8, value.part, 0, 4294967295, "ReadSnapshot.part");
  }
};

export const readStopSnapshot = (reader: Reader, end: number): StopSnapshot => {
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

export const writeStopSnapshot = (writer: Writer, value: StopSnapshot): void => {
  writer.unknown(value.unknown, 0, "StopSnapshot.unknown");
};

export const readLoadPart = (reader: Reader, end: number): LoadPart => {
  let part: Uint8Array = NO_BYTES;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        part = reader.bytes(end, 1, 262144);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { part, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeLoadPart = (writer: Writer, value: LoadPart): void => {
  writer.unknown(value.unknown, 2, "LoadPart.unknown");
  {
    writer.bytes(10, value.part, 1, 262144, "LoadPart.part");
  }
};

export const readComparePart = (reader: Reader, end: number): ComparePart => {
  let part: Uint8Array = NO_BYTES;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        part = reader.bytes(end, 1, 262144);
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { part, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeComparePart = (writer: Writer, value: ComparePart): void => {
  writer.unknown(value.unknown, 2, "ComparePart.unknown");
  {
    writer.bytes(10, value.part, 1, 262144, "ComparePart.part");
  }
};

export const readCoreInput = (reader: Reader, end: number): CoreInput => {
  const kept = reader.hold(100000);
  let kind: CoreInputKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 32766, 2, start);
        kind = { case: "load", value: v1.readEntries(reader, reader.message(end, 9007199254740991)) };
        break;
      case 18:
        seen = reader.once(seen, 32766, 4, start);
        kind = { case: "decide", value: readDecide(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 32766, 8, start);
        kind = { case: "stored", value: readStored(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 32766, 16, start);
        kind = { case: "dropped", value: readDropped(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 32766, 32, start);
        kind = { case: "preview", value: readShowOpenEdits(reader, reader.message(end, 33554432)) };
        break;
      case 50:
        seen = reader.once(seen, 32766, 64, start);
        kind = { case: "read", value: readRead(reader, reader.message(end, 9007199254740991)) };
        break;
      case 58:
        seen = reader.once(seen, 32766, 128, start);
        kind = { case: "changes", value: readReadChanges(reader, reader.message(end, 9007199254740991)) };
        break;
      case 66:
        seen = reader.once(seen, 32766, 256, start);
        kind = { case: "snapshot", value: readReadSnapshot(reader, reader.message(end, 9007199254740991)) };
        break;
      case 74:
        seen = reader.once(seen, 32766, 512, start);
        kind = { case: "stopSnapshot", value: readStopSnapshot(reader, reader.message(end, 9007199254740991)) };
        break;
      case 82:
        seen = reader.once(seen, 32766, 1024, start);
        kind = { case: "loadPart", value: readLoadPart(reader, reader.message(end, 9007199254740991)) };
        break;
      case 90:
        seen = reader.once(seen, 32766, 2048, start);
        kind = { case: "comparePart", value: readComparePart(reader, reader.message(end, 9007199254740991)) };
        break;
      case 98:
        seen = reader.once(seen, 32766, 4096, start);
        kind = { case: "endAccess", value: readEndAccess(reader, reader.message(end, 9007199254740991)) };
        break;
      case 106:
        seen = reader.once(seen, 32766, 8192, start);
        kind = { case: "accessEnds", value: readReadAccessEnds(reader, reader.message(end, 9007199254740991)) };
        break;
      case 114:
        seen = reader.once(seen, 32766, 16384, start);
        kind = { case: "forgetClients", value: readForgetClients(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 32766, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  reader.release(kept);

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeCoreInput = (writer: Writer, value: CoreInput): void => {
  const kept = writer.hold(100000, "CoreInput");
  writer.unknown(value.unknown, 32766, "CoreInput.unknown");
  switch (value.kind.case) {
    case "load": {
      const before = writer.used;
      v1.writeEntries(writer, value.kind.value);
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
    case "changes": {
      const before = writer.used;
      writeReadChanges(writer, value.kind.value);
      writer.message(58, before);
      break;
    }
    case "snapshot": {
      const before = writer.used;
      writeReadSnapshot(writer, value.kind.value);
      writer.message(66, before);
      break;
    }
    case "stopSnapshot": {
      const before = writer.used;
      writeStopSnapshot(writer, value.kind.value);
      writer.message(74, before);
      break;
    }
    case "loadPart": {
      const before = writer.used;
      writeLoadPart(writer, value.kind.value);
      writer.message(82, before);
      break;
    }
    case "comparePart": {
      const before = writer.used;
      writeComparePart(writer, value.kind.value);
      writer.message(90, before);
      break;
    }
    case "endAccess": {
      const before = writer.used;
      writeEndAccess(writer, value.kind.value);
      writer.message(98, before);
      break;
    }
    case "accessEnds": {
      const before = writer.used;
      writeReadAccessEnds(writer, value.kind.value);
      writer.message(106, before);
      break;
    }
    case "forgetClients": {
      const before = writer.used;
      writeForgetClients(writer, value.kind.value);
      writer.message(114, before);
      break;
    }
    case "unknown":
      break;
  }
  writer.release(kept);
};

export const readDone = (reader: Reader, end: number): Done => {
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

export const writeDone = (writer: Writer, value: Done): void => {
  writer.unknown(value.unknown, 0, "Done.unknown");
};

export const readDecided = (reader: Reader, end: number): Decided => {
  let clientId: string = "";
  let editNumber: number = 0;
  let position: number = 0;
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
      case 24:
        seen = reader.once(seen, 8, 8, start);
        position = reader.unsigned(end, 0, 9007199254740991);
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { clientId, editNumber, position, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeDecided = (writer: Writer, value: Decided): void => {
  writer.unknown(value.unknown, 14, "Decided.unknown");
  if (value.position !== 0) {
    writer.unsigned(24, value.position, 0, 9007199254740991, "Decided.position");
  }
  {
    writer.unsigned(16, value.editNumber, 1, 9007199254740991, "Decided.editNumber");
  }
  {
    writer.text(10, value.clientId, 1, 64, "Decided.clientId");
  }
};

export const readBatch = (reader: Reader, end: number): Batch => {
  let expectedHead: number = 0;
  const entries: Uint8Array[] = [];
  const decided: Decided[] = [];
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
        entries.push(reader.bytes(end, 1, 4194304));
        break;
      case 26:
        reader.room(decided.length, 256, start);
        decided.push(readDecided(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  reader.counted(expectedHead, entries.length, end);

  return { expectedHead, entries, decided, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeBatch = (writer: Writer, value: Batch): void => {
  writer.counted(value.expectedHead, value.entries.length, "Batch.entries");
  writer.unknown(value.unknown, 14, "Batch.unknown");
  writer.count(value.decided.length, 256, "Batch.decided");

  for (let index = value.decided.length - 1; index >= 0; index -= 1) {
    const item = value.decided[index];

    if (item !== undefined) {
      const before = writer.used;
      writeDecided(writer, item);
      writer.message(26, before);
    }
  }
  writer.count(value.entries.length, 256, "Batch.entries");

  for (let index = value.entries.length - 1; index >= 0; index -= 1) {
    const item = value.entries[index];

    if (item !== undefined) {
      writer.bytes(18, item, 1, 4194304, "Batch.entries");
    }
  }
  if (value.expectedHead !== 0) {
    writer.unsigned(8, value.expectedHead, 0, 9007199254740991, "Batch.expectedHead");
  }
};

export const readReleased = (reader: Reader, end: number): Released => {
  const answers: v1.Answer[] = [];
  let toSend: v1.Entries | undefined = undefined;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(answers.length, 256, start);
        answers.push(v1.readAnswer(reader, reader.message(end, 9007199254740991)));
        break;
      case 18:
        seen = reader.once(seen, 4, 4, start);
        toSend = v1.readEntries(reader, reader.message(end, 9007199254740991));
        break;
      default:
        reader.skip(key, 6, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { answers, toSend, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeReleased = (writer: Writer, value: Released): void => {
  writer.unknown(value.unknown, 6, "Released.unknown");
  if (value.toSend !== undefined) {
    const before = writer.used;
    v1.writeEntries(writer, value.toSend);
    writer.message(18, before);
  }
  writer.count(value.answers.length, 256, "Released.answers");

  for (let index = value.answers.length - 1; index >= 0; index -= 1) {
    const item = value.answers[index];

    if (item !== undefined) {
      const before = writer.used;
      v1.writeAnswer(writer, item);
      writer.message(10, before);
    }
  }
};

export const readKnown = (reader: Reader, end: number): Known => {
  const answers: v1.Answer[] = [];
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(answers.length, 100000, start);
        answers.push(v1.readAnswer(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 2, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { answers, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeKnown = (writer: Writer, value: Known): void => {
  writer.unknown(value.unknown, 2, "Known.unknown");
  writer.count(value.answers.length, 100000, "Known.answers");

  for (let index = value.answers.length - 1; index >= 0; index -= 1) {
    const item = value.answers[index];

    if (item !== undefined) {
      const before = writer.used;
      v1.writeAnswer(writer, item);
      writer.message(10, before);
    }
  }
};

export const readSettledNumber = (reader: Reader, end: number): SettledNumber => {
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
        seen = reader.once(seen, 56, 8, start);
        outcome = { case: "saved", value: v1.readSaved(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 56, 16, start);
        outcome = { case: "refused", value: v1.readRefused(reader, reader.message(end, 9007199254740991)) };
        break;
      case 42:
        seen = reader.once(seen, 56, 32, start);
        outcome = { case: "undone", value: v1.readUndone(reader, reader.message(end, 9007199254740991)) };
        break;
      default:
        reader.skip(key, 62, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 6) !== 6) return reader.stop("missing", end);

  return { number, digest, outcome, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeSettledNumber = (writer: Writer, value: SettledNumber): void => {
  writer.unknown(value.unknown, 62, "SettledNumber.unknown");
  switch (value.outcome.case) {
    case "saved": {
      const before = writer.used;
      v1.writeSaved(writer, value.outcome.value);
      writer.message(26, before);
      break;
    }
    case "refused": {
      const before = writer.used;
      v1.writeRefused(writer, value.outcome.value);
      writer.message(34, before);
      break;
    }
    case "undone": {
      const before = writer.used;
      v1.writeUndone(writer, value.outcome.value);
      writer.message(42, before);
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

export const readClientRecord = (reader: Reader, end: number): ClientRecord => {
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

export const writeClientRecord = (writer: Writer, value: ClientRecord): void => {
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

export const readView = (reader: Reader, end: number): View => {
  let head: number = 0;
  const objects: v1.CanvasObject[] = [];
  const deletedIds: string[] = [];
  const clients: ClientRecord[] = [];
  let more: boolean = false;
  const writers: v1.Author[] = [];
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
        objects.push(v1.readCanvasObject(reader, reader.message(end, 9007199254740991)));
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
      case 50:
        reader.room(writers.length, 1000000, start);
        writers.push(v1.readAuthor(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 126, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { head, objects, deletedIds, clients, more, writers, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeView = (writer: Writer, value: View): void => {
  writer.unknown(value.unknown, 126, "View.unknown");
  writer.count(value.writers.length, 1000000, "View.writers");

  for (let index = value.writers.length - 1; index >= 0; index -= 1) {
    const item = value.writers[index];

    if (item !== undefined) {
      const before = writer.used;
      v1.writeAuthor(writer, item);
      writer.message(50, before);
    }
  }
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
      v1.writeCanvasObject(writer, item);
      writer.message(18, before);
    }
  }
  if (value.head !== 0) {
    writer.unsigned(8, value.head, 0, 9007199254740991, "View.head");
  }
};

export const readShown = (reader: Reader, end: number): Shown => {
  const objects: v1.CanvasObject[] = [];
  let more: boolean = false;
  const writers: v1.Author[] = [];
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(objects.length, 1000000, start);
        objects.push(v1.readCanvasObject(reader, reader.message(end, 9007199254740991)));
        break;
      case 16:
        seen = reader.once(seen, 4, 4, start);
        more = reader.unsigned(end, 0, 1) === 1;
        break;
      case 26:
        reader.room(writers.length, 1000000, start);
        writers.push(v1.readAuthor(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 14, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { objects, more, writers, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeShown = (writer: Writer, value: Shown): void => {
  writer.unknown(value.unknown, 14, "Shown.unknown");
  writer.count(value.writers.length, 1000000, "Shown.writers");

  for (let index = value.writers.length - 1; index >= 0; index -= 1) {
    const item = value.writers[index];

    if (item !== undefined) {
      const before = writer.used;
      v1.writeAuthor(writer, item);
      writer.message(26, before);
    }
  }
  if (value.more) {
    writer.flag(16, value.more);
  }
  writer.count(value.objects.length, 1000000, "Shown.objects");

  for (let index = value.objects.length - 1; index >= 0; index -= 1) {
    const item = value.objects[index];

    if (item !== undefined) {
      const before = writer.used;
      v1.writeCanvasObject(writer, item);
      writer.message(10, before);
    }
  }
};

export const readChanges = (reader: Reader, end: number): Changes => {
  let number: number = 0;
  let whole: boolean = false;
  const objects: v1.CanvasObject[] = [];
  const removedIds: string[] = [];
  let more: boolean = false;
  const writers: v1.Author[] = [];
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
      case 16:
        seen = reader.once(seen, 4, 4, start);
        whole = reader.unsigned(end, 0, 1) === 1;
        break;
      case 26:
        reader.room(objects.length, 1000000, start);
        objects.push(v1.readCanvasObject(reader, reader.message(end, 9007199254740991)));
        break;
      case 34:
        reader.room(removedIds.length, 65536, start);
        removedIds.push(reader.text(end, 1, 64));
        break;
      case 40:
        seen = reader.once(seen, 32, 32, start);
        more = reader.unsigned(end, 0, 1) === 1;
        break;
      case 50:
        reader.room(writers.length, 1000000, start);
        writers.push(v1.readAuthor(reader, reader.message(end, 9007199254740991)));
        break;
      default:
        reader.skip(key, 126, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { number, whole, objects, removedIds, more, writers, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeChanges = (writer: Writer, value: Changes): void => {
  writer.unknown(value.unknown, 126, "Changes.unknown");
  writer.count(value.writers.length, 1000000, "Changes.writers");

  for (let index = value.writers.length - 1; index >= 0; index -= 1) {
    const item = value.writers[index];

    if (item !== undefined) {
      const before = writer.used;
      v1.writeAuthor(writer, item);
      writer.message(50, before);
    }
  }
  if (value.more) {
    writer.flag(40, value.more);
  }
  writer.count(value.removedIds.length, 65536, "Changes.removedIds");

  for (let index = value.removedIds.length - 1; index >= 0; index -= 1) {
    const item = value.removedIds[index];

    if (item !== undefined) {
      writer.text(34, item, 1, 64, "Changes.removedIds");
    }
  }
  writer.count(value.objects.length, 1000000, "Changes.objects");

  for (let index = value.objects.length - 1; index >= 0; index -= 1) {
    const item = value.objects[index];

    if (item !== undefined) {
      const before = writer.used;
      v1.writeCanvasObject(writer, item);
      writer.message(26, before);
    }
  }
  if (value.whole) {
    writer.flag(16, value.whole);
  }
  {
    writer.unsigned(8, value.number, 1, 9007199254740991, "Changes.number");
  }
};

export const readPart = (reader: Reader, end: number): Part => {
  let part: Uint8Array = NO_BYTES;
  let more: boolean = false;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 2, 2, start);
        part = reader.bytes(end, 1, 262144);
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

  if ((seen & 2) !== 2) return reader.stop("missing", end);

  return { part, more, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writePart = (writer: Writer, value: Part): void => {
  writer.unknown(value.unknown, 6, "Part.unknown");
  if (value.more) {
    writer.flag(16, value.more);
  }
  {
    writer.bytes(10, value.part, 1, 262144, "Part.part");
  }
};

export const readCompared = (reader: Reader, end: number): Compared => {
  let equal: boolean = false;
  let more: boolean = false;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 8:
        seen = reader.once(seen, 2, 2, start);
        equal = reader.unsigned(end, 0, 1) === 1;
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

  return { equal, more, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeCompared = (writer: Writer, value: Compared): void => {
  writer.unknown(value.unknown, 6, "Compared.unknown");
  if (value.more) {
    writer.flag(16, value.more);
  }
  if (value.equal) {
    writer.flag(8, value.equal);
  }
};

export const readAccessEnds = (reader: Reader, end: number): AccessEnds => {
  const ends: v1.AccessEnd[] = [];
  let more: boolean = false;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        reader.room(ends.length, 1000000, start);
        ends.push(v1.readAccessEnd(reader, reader.message(end, 9007199254740991)));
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

  return { ends, more, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeAccessEnds = (writer: Writer, value: AccessEnds): void => {
  writer.unknown(value.unknown, 6, "AccessEnds.unknown");
  if (value.more) {
    writer.flag(16, value.more);
  }
  writer.count(value.ends.length, 1000000, "AccessEnds.ends");

  for (let index = value.ends.length - 1; index >= 0; index -= 1) {
    const item = value.ends[index];

    if (item !== undefined) {
      const before = writer.used;
      v1.writeAccessEnd(writer, item);
      writer.message(10, before);
    }
  }
};

export const readCoreOutput = (reader: Reader, end: number): CoreOutput => {
  let kind: CoreOutputKind = UNKNOWN_CASE;
  let seen = 0;
  let ranges: Ranges | undefined;

  while (reader.at < end) {
    const start = reader.at;
    const key = reader.key(end);

    switch (key) {
      case 10:
        seen = reader.once(seen, 4094, 2, start);
        kind = { case: "done", value: readDone(reader, reader.message(end, 9007199254740991)) };
        break;
      case 18:
        seen = reader.once(seen, 4094, 4, start);
        kind = { case: "toStore", value: readBatch(reader, reader.message(end, 9007199254740991)) };
        break;
      case 26:
        seen = reader.once(seen, 4094, 8, start);
        kind = { case: "released", value: readReleased(reader, reader.message(end, 9007199254740991)) };
        break;
      case 34:
        seen = reader.once(seen, 4094, 16, start);
        kind = { case: "view", value: readView(reader, reader.message(end, 4194304)) };
        break;
      case 42:
        seen = reader.once(seen, 4094, 32, start);
        kind = { case: "shown", value: readShown(reader, reader.message(end, 4194304)) };
        break;
      case 48:
        seen = reader.once(seen, 4094, 64, start);
        kind = { case: "fault", value: reader.unsigned(end, 1, 2147483647) };
        break;
      case 58:
        seen = reader.once(seen, 4094, 128, start);
        kind = { case: "known", value: readKnown(reader, reader.message(end, 9007199254740991)) };
        break;
      case 66:
        seen = reader.once(seen, 4094, 256, start);
        kind = { case: "changes", value: readChanges(reader, reader.message(end, 4194304)) };
        break;
      case 74:
        seen = reader.once(seen, 4094, 512, start);
        kind = { case: "part", value: readPart(reader, reader.message(end, 9007199254740991)) };
        break;
      case 82:
        seen = reader.once(seen, 4094, 1024, start);
        kind = { case: "compared", value: readCompared(reader, reader.message(end, 9007199254740991)) };
        break;
      case 90:
        seen = reader.once(seen, 4094, 2048, start);
        kind = { case: "accessEnds", value: readAccessEnds(reader, reader.message(end, 4194304)) };
        break;
      default:
        reader.skip(key, 4094, start, end);
        ranges = reader.keep(ranges, start);
    }
  }

  return { kind, unknown: ranges === undefined ? undefined : reader.joined(ranges) };
};

export const writeCoreOutput = (writer: Writer, value: CoreOutput): void => {
  writer.unknown(value.unknown, 4094, "CoreOutput.unknown");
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
    case "known": {
      const before = writer.used;
      writeKnown(writer, value.kind.value);
      writer.message(58, before);
      break;
    }
    case "changes": {
      const before = writer.used;
      const outer = writer.narrow(4194304, "too_long", "CoreOutput.changes");
      writeChanges(writer, value.kind.value);
      writer.widen(outer);
      writer.message(66, before);
      break;
    }
    case "part": {
      const before = writer.used;
      writePart(writer, value.kind.value);
      writer.message(74, before);
      break;
    }
    case "compared": {
      const before = writer.used;
      writeCompared(writer, value.kind.value);
      writer.message(82, before);
      break;
    }
    case "accessEnds": {
      const before = writer.used;
      const outer = writer.narrow(4194304, "too_long", "CoreOutput.accessEnds");
      writeAccessEnds(writer, value.kind.value);
      writer.widen(outer);
      writer.message(90, before);
      break;
    }
    case "unknown":
      break;
  }
};

export const hasUnknownProposal = (value: Proposal): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  v1.hasUnknownSender(value.sender) ||
  v1.hasUnknownRights(value.can);

export const hasUnknownOpenEdit = (value: OpenEdit): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  v1.hasUnknownSender(value.sender);

export const hasUnknownDecide = (value: Decide): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.proposals.some(hasUnknownProposal);

export const hasUnknownEndAccess = (value: EndAccess): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownForgetClients = (value: ForgetClients): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownStored = (value: Stored): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownDropped = (value: Dropped): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownDropReason(value.reason);

export const hasUnknownKindDropped = (value: Dropped): boolean =>
  !isKnownDropReason(value.reason);

export const hasUnknownShowOpenEdits = (value: ShowOpenEdits): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.proposals.some(hasUnknownOpenEdit);

export const hasUnknownRead = (value: Read): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  !isKnownStateCopy(value.copy);

export const hasUnknownKindRead = (value: Read): boolean =>
  !isKnownStateCopy(value.copy);

export const hasUnknownReadChanges = (value: ReadChanges): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownReadAccessEnds = (value: ReadAccessEnds): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownReadSnapshot = (value: ReadSnapshot): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownStopSnapshot = (value: StopSnapshot): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownLoadPart = (value: LoadPart): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownComparePart = (value: ComparePart): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. It does not look into Edit. */
export const hasUnknownCoreInput = (value: CoreInput): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "load" && v1.hasUnknownEntries(value.kind.value)) ||
  (value.kind.case === "decide" && hasUnknownDecide(value.kind.value)) ||
  (value.kind.case === "stored" && hasUnknownStored(value.kind.value)) ||
  (value.kind.case === "dropped" && hasUnknownDropped(value.kind.value)) ||
  (value.kind.case === "preview" && hasUnknownShowOpenEdits(value.kind.value)) ||
  (value.kind.case === "read" && hasUnknownRead(value.kind.value)) ||
  (value.kind.case === "changes" && hasUnknownReadChanges(value.kind.value)) ||
  (value.kind.case === "snapshot" && hasUnknownReadSnapshot(value.kind.value)) ||
  (value.kind.case === "stopSnapshot" && hasUnknownStopSnapshot(value.kind.value)) ||
  (value.kind.case === "loadPart" && hasUnknownLoadPart(value.kind.value)) ||
  (value.kind.case === "comparePart" && hasUnknownComparePart(value.kind.value)) ||
  (value.kind.case === "endAccess" && hasUnknownEndAccess(value.kind.value)) ||
  (value.kind.case === "accessEnds" && hasUnknownReadAccessEnds(value.kind.value)) ||
  (value.kind.case === "forgetClients" && hasUnknownForgetClients(value.kind.value));

/** Whether a oneof or an enum in here has a value that this schema does not have. It does not look into Edit. */
export const hasUnknownKindCoreInput = (value: CoreInput): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "dropped" && hasUnknownKindDropped(value.kind.value)) ||
  (value.kind.case === "read" && hasUnknownKindRead(value.kind.value));

export const hasUnknownDone = (value: Done): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownDecided = (value: Decided): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownBatch = (value: Batch): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.decided.some(hasUnknownDecided);

export const hasUnknownReleased = (value: Released): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.answers.some(v1.hasUnknownAnswer) ||
  (value.toSend !== undefined && v1.hasUnknownEntries(value.toSend));

export const hasUnknownKindReleased = (value: Released): boolean =>
  value.answers.some(v1.hasUnknownKindAnswer);

export const hasUnknownKnown = (value: Known): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.answers.some(v1.hasUnknownAnswer);

export const hasUnknownKindKnown = (value: Known): boolean =>
  value.answers.some(v1.hasUnknownKindAnswer);

export const hasUnknownSettledNumber = (value: SettledNumber): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.outcome.case === "unknown" ||
  (value.outcome.case === "saved" && v1.hasUnknownSaved(value.outcome.value)) ||
  (value.outcome.case === "refused" && v1.hasUnknownRefused(value.outcome.value)) ||
  (value.outcome.case === "undone" && v1.hasUnknownUndone(value.outcome.value));

export const hasUnknownKindSettledNumber = (value: SettledNumber): boolean =>
  value.outcome.case === "unknown" ||
  (value.outcome.case === "refused" && v1.hasUnknownKindRefused(value.outcome.value));

export const hasUnknownClientRecord = (value: ClientRecord): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.settled.some(hasUnknownSettledNumber);

export const hasUnknownKindClientRecord = (value: ClientRecord): boolean =>
  value.settled.some(hasUnknownKindSettledNumber);

export const hasUnknownView = (value: View): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.objects.some(v1.hasUnknownCanvasObject) ||
  value.clients.some(hasUnknownClientRecord) ||
  value.writers.some(v1.hasUnknownAuthor);

export const hasUnknownKindView = (value: View): boolean =>
  value.objects.some(v1.hasUnknownKindCanvasObject) ||
  value.clients.some(hasUnknownKindClientRecord);

export const hasUnknownShown = (value: Shown): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.objects.some(v1.hasUnknownCanvasObject) ||
  value.writers.some(v1.hasUnknownAuthor);

export const hasUnknownKindShown = (value: Shown): boolean =>
  value.objects.some(v1.hasUnknownKindCanvasObject);

export const hasUnknownChanges = (value: Changes): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.objects.some(v1.hasUnknownCanvasObject) ||
  value.writers.some(v1.hasUnknownAuthor);

export const hasUnknownKindChanges = (value: Changes): boolean =>
  value.objects.some(v1.hasUnknownKindCanvasObject);

export const hasUnknownPart = (value: Part): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownCompared = (value: Compared): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0);

export const hasUnknownAccessEnds = (value: AccessEnds): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.ends.some(v1.hasUnknownAccessEnd);

/** Whether anything in here is not in this schema: a field, a kind or a number of an enum. */
export const hasUnknownCoreOutput = (value: CoreOutput): boolean =>
  (value.unknown !== undefined && value.unknown.length > 0) ||
  value.kind.case === "unknown" ||
  (value.kind.case === "done" && hasUnknownDone(value.kind.value)) ||
  (value.kind.case === "toStore" && hasUnknownBatch(value.kind.value)) ||
  (value.kind.case === "released" && hasUnknownReleased(value.kind.value)) ||
  (value.kind.case === "view" && hasUnknownView(value.kind.value)) ||
  (value.kind.case === "shown" && hasUnknownShown(value.kind.value)) ||
  (value.kind.case === "fault" && !isKnownFault(value.kind.value)) ||
  (value.kind.case === "known" && hasUnknownKnown(value.kind.value)) ||
  (value.kind.case === "changes" && hasUnknownChanges(value.kind.value)) ||
  (value.kind.case === "part" && hasUnknownPart(value.kind.value)) ||
  (value.kind.case === "compared" && hasUnknownCompared(value.kind.value)) ||
  (value.kind.case === "accessEnds" && hasUnknownAccessEnds(value.kind.value));

/** Whether a oneof or an enum in here has a value that this schema does not have. */
export const hasUnknownKindCoreOutput = (value: CoreOutput): boolean =>
  value.kind.case === "unknown" ||
  (value.kind.case === "released" && hasUnknownKindReleased(value.kind.value)) ||
  (value.kind.case === "view" && hasUnknownKindView(value.kind.value)) ||
  (value.kind.case === "shown" && hasUnknownKindShown(value.kind.value)) ||
  (value.kind.case === "fault" && !isKnownFault(value.kind.value)) ||
  (value.kind.case === "known" && hasUnknownKindKnown(value.kind.value)) ||
  (value.kind.case === "changes" && hasUnknownKindChanges(value.kind.value));

export const itemsInProposal = (value: Proposal): number =>
  v1.itemsInEdit(value.edit);

export const itemsInOpenEdit = (value: OpenEdit): number =>
  v1.itemsInEdit(value.edit);

export const itemsInDecide = (value: Decide): number =>
  total(value.proposals, itemsInProposal) +
  value.heldIds.length;

export const itemsInShowOpenEdits = (value: ShowOpenEdits): number =>
  total(value.proposals, itemsInOpenEdit);

/** How many items this has against the limit in `maxItems`. */
export const itemsInCoreInput = (value: CoreInput): number =>
  (value.kind.case === "load" ? v1.itemsInEntries(value.kind.value) : 0) +
  (value.kind.case === "decide" ? itemsInDecide(value.kind.value) : 0) +
  (value.kind.case === "preview" ? itemsInShowOpenEdits(value.kind.value) : 0);

export const itemsInBatch = (value: Batch): number =>
  value.entries.length +
  value.decided.length;

export const itemsInReleased = (value: Released): number =>
  value.answers.length +
  (value.toSend === undefined ? 0 : v1.itemsInEntries(value.toSend));

export const itemsInKnown = (value: Known): number =>
  value.answers.length;

export const itemsInClientRecord = (value: ClientRecord): number =>
  value.settled.length;

export const itemsInView = (value: View): number =>
  total(value.objects, v1.itemsInCanvasObject) +
  value.deletedIds.length +
  total(value.clients, itemsInClientRecord) +
  value.writers.length;

export const itemsInShown = (value: Shown): number =>
  total(value.objects, v1.itemsInCanvasObject) +
  value.writers.length;

export const itemsInChanges = (value: Changes): number =>
  total(value.objects, v1.itemsInCanvasObject) +
  value.removedIds.length +
  value.writers.length;

export const itemsInAccessEnds = (value: AccessEnds): number =>
  value.ends.length;

export const itemsInCoreOutput = (value: CoreOutput): number =>
  (value.kind.case === "toStore" ? itemsInBatch(value.kind.value) : 0) +
  (value.kind.case === "released" ? itemsInReleased(value.kind.value) : 0) +
  (value.kind.case === "view" ? itemsInView(value.kind.value) : 0) +
  (value.kind.case === "shown" ? itemsInShown(value.kind.value) : 0) +
  (value.kind.case === "known" ? itemsInKnown(value.kind.value) : 0) +
  (value.kind.case === "changes" ? itemsInChanges(value.kind.value) : 0) +
  (value.kind.case === "accessEnds" ? itemsInAccessEnds(value.kind.value) : 0);

export const encodeCoreInput = (value: CoreInput): Encoded =>
  encode(value, 33555456, "CoreInput", writeCoreInput);

export const decodeCoreInput = (data: Uint8Array): Decoded<CoreInput> =>
  decode(data, 33555456, readCoreInput);

export const encodeCoreOutput = (value: CoreOutput): Encoded =>
  encode(value, 301989888, "CoreOutput", writeCoreOutput);

export const decodeCoreOutput = (data: Uint8Array): Decoded<CoreOutput> =>
  decode(data, 301989888, readCoreOutput);
