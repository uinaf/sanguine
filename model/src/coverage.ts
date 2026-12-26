import type { Watcher } from "./compare.ts";
import { takenOf } from "./core.ts";
import { damages, runsAsStored } from "./damage.ts";
import {
  applyChanges,
  applyTo,
  draftOf,
  changesSize,
  entrySize,
  objectSize,
  plainValue,
  coverOf,
  emptyDocument,
  findObject,
} from "./document.ts";
import type { Document, HeldObject } from "./document.ts";
import {
  decodeCoreInput,
  decodeEntry,
  usualTime,
  DropReason,
  farthest,
  Fault,
  KeptReason,
  lastNumber,
  maxCount,
  maxSize,
  RefusalReason,
  RunEnd,
  RunStage,
  valueLimit,
} from "./messages.ts";
import type {
  Answer,
  Author,
  Change,
  ClientRecord,
  CoreInputKind,
  Decide,
  Edit,
  From,
  Kept,
  Place,
  Point,
  EndAccess,
  OpenEdit,
  Proposal,
  StoredChange,
  Undo,
  Value,
} from "./messages.ts";
import { applyFitting, clientOf, decideEdit } from "./model.ts";
import type { Client, Copy, NewEntry, State } from "./model.ts";
import { cutNames, misfitNames } from "./damage-parts.ts";
import { badTurns, changesTurns, checkTurns, endsTurns, strangeInputs } from "./run.ts";
import type { Op, Seen, Sent } from "./run.ts";
import { authorOf, isOpen, mostClosedRuns, noteChanges, sizeOfRun, undoLimit } from "./runs.ts";
import { sizeOfUndo } from "./undo.ts";
import type { Run } from "./runs.ts";
import { readPart } from "./snapshot.ts";
import { sameAuthor } from "./writers.ts";
import { isOver, lastStopOf, openRunsOf, pairOf, personOf } from "./passes.ts";
import { lastSavedOf, longestMemory, oldUpTo, withoutClients } from "./forgetting.ts";
import { hasUnknownKind, hasUnknownPart } from "./unknown.ts";
import { byBytes, same, textSize } from "./values.ts";
import { mostWork, Work } from "./work.ts";

type Name<T> = Exclude<Extract<keyof T, string>, "unspecified">;

const namesOf = <T extends object>(numbers: T): ReadonlyArray<Name<T>> =>
  Object.keys(numbers).filter((name): name is Name<T> => name !== "unspecified" && name in numbers);

export const reasonNames = namesOf(RefusalReason);
export const faultNames = namesOf(Fault);

const nameIn = <T extends Readonly<Record<string, number>>>(
  numbers: T,
  names: ReadonlyArray<Name<T>>,
  wanted: number,
): Name<T> => {
  const found = names.find((name) => numbers[name] === wanted);

  if (found === undefined) {
    throw new Error(`the model used the number ${wanted}`);
  }

  return found;
};

const interrupting = [
  "decide",
  "preview",
  "load",
  "stored",
  "dropped",
  "unreadable",
  "undecodable",
  "endAccess",
  "forgetClients",
] as const;

const longCopies = ["confirmed", "decided", "shown", "changes"] as const;

const treeReasons = [
  "moved",
  "parentDeleted",
  "parentMissing",
  "wouldLoop",
  "tooDeep",
  "hasChildren",
] as const;

const earlierKinds = ["made", "object", "ancestors", "move", "order", "point", "field"] as const;

const seenKinds = ["setPoint", "setOrder", "move", "delete"] as const;

const startRights = [
  "canComment",
  "canSuggest",
  "canEdit",
  "canApprove",
  "canExport",
  "canAdmin",
] as const;

const cases = [
  "answer saved",
  "answer forgotten",
  "answer undone",
  ...reasonNames.map((reason) => `refused ${reason}` as const),
  ...faultNames.map((fault) => `fault ${fault}` as const),
  "fault batchOpen on load",
  "fault batchOpen on decide",
  "fault batchOpen on preview",
  "fault noBatch on stored",
  "fault noBatch on dropped",
  "fault wrongHead on stored",
  "fault wrongHead on dropped",
  "fault wrongPosition too low",
  "fault wrongPosition too high",
  "fault wrongPosition with no entries",
  "fault wrongPosition before badEntry",
  "fault while a preview is shown",
  ...strangeInputs.map((what) => `unreadable input: ${what}` as const),
  "head of an older group",
  ...badTurns.map((turn) => `page out of turn: ${turn}` as const),
  "input between two pages, and more would follow",
  "page skipped, and more would follow",
  "page of another copy, and more would follow",
  "reading started again, and more would follow",
  "reading of another copy started, and more would follow",
  "wrong page asked first, and more would follow",
  "page asked again, and more would follow",
  ...interrupting.flatMap((input) =>
    longCopies.map((copy) => `${input} between two pages of ${copy}` as const),
  ),
  ...changesTurns.map((turn) => `page of changes out of turn: ${turn}` as const),
  "page that ends with a deleted id",
  "client on two pages",
  "client above floor 1 on two pages",

  "resend below the floor",
  "resend at the floor",
  "resend above the floor",
  "resend of a saved edit",
  "resend of a refused edit",
  "resend with other changes and the same digest",
  "resend in the same group",
  "resend with a later floor",
  "reused number with a floor that would erase answers",
  "new edit that raises the floor",
  "new edit with a floor below the one of its client",
  "new edit that makes the core forget a saved edit",
  "new edit that makes the core forget a refusal",
  "refusal with a later floor",
  "undone with a later floor",
  "request that raises the floor",
  "forgotten because of a loaded entry",
  "dropped group with a later floor",
  "preview that raises a floor",
  "preview with a request that has a later floor",
  "oldest open number above the edit's number",
  "number with a gap before it",
  "number lower than one already settled",
  "largest number",
  "reused number with a digest that ends the same",
  "same number and digest from two clients",
  "client with more than 256 settled numbers",
  "client with more than 1,000 settled numbers in front of another",
  "more than 1,000 objects",
  "20 clients or more",

  "unknown kind of change",
  "unknown kind of value",
  "unknown field only",
  "unknown kind of request",
  "unknown field in a request",
  "unknown reason for an end",
  "changes and a request",
  "start by hand",
  "start that names a run",
  "no changes, only an unknown field",

  "run started",
  "run started that knows how many objects it plans",
  "run ended: finished",
  "run ended: stopped",
  "run ended: failed",
  "end of a run that is not there",
  "end of a run that has ended",
  "end of a run that is undone",
  "end of a run of somebody else",
  "acting: by hand with a run",
  "acting: an agent without a run",
  "acting: a run that is not there",
  "acting: a run that has ended",
  "acting: a run that is undone",
  "acting: a run of another agent",
  "acting: a run for another person",
  "acting: a run that started in the same group",

  "undo",
  "undo of an open run",
  "undo of a run that has ended",
  "undo by hand",
  "undo by an agent in another run",
  "undo by an agent in the run itself",
  "undo with nothing in it",
  "undo with only kept parts",
  "undo with 2 objects or more",
  "undo with 10,000 objects",
  "undo with 20,400 items",
  "undo with 4 MiB",
  "undo of a run that started in the same group",
  "undo: a field that goes away",
  "undo: a value by somebody who works by hand",
  "undo: a value by another run",
  "undo: a value by a run that is undone",
  "undo: a value by the one who asks",
  "undo: an earlier value that is nothing",
  "undo: a field that the run wrote more than once",
  "undo: a field that somebody else changed",
  "undo: a field that another run changed",
  "undo: a field that the same agent changed in another run",
  "undo: the same value again by somebody else",
  "undo: an object that was deleted",
  "undo: an object with both parts",
  "undo: a field that somebody holds",
  "undo: a held object with a field that somebody else changed",
  "undo: a held object that was deleted",
  "undo: a held object beside a free one",
  "undo: kept because of something inside",
  "undo: kept because of something around",
  "undo: kept after a move into a held object in the same group",
  "undo: a value by a run whose undo kept it",
  "undone: asked again in the same group",
  "undone: the acting run is not open",
  "undone: known",
  "undo refused, too old",
  "edit refused, the run is full of items",
  "edit refused, the run is full of bytes",
  "an old open run keeps its record",

  "undo: an object goes",
  "undo: an object goes after what lay in it",
  "undo: an object comes back",
  "undo: an object comes back into one that comes back",
  "undo: an object comes back elsewhere",
  "undo: an object comes back at the top, elsewhere",
  "undo: an object comes back and is clamped",
  "undo: an object comes back beside one with the highest key",
  "undo: an object that the run made and deleted comes back",
  "undo: an object that the run made and deleted stays away",
  "undo: a place goes back in its parent",
  "undo: a point goes back in its parent",
  "undo: a move goes back",
  "undo: a move goes back only to an earlier one of the run",
  "undo: a place, changed",
  "undo: a point, changed",
  "undo: a place, blocked by the other half",
  "undo: a point, blocked by the other half",
  "undo: a move, blocked",
  "undo: a move, blocked and back at the parent of the delete",
  "undo: a move, held",
  "undo: a move, its home is in a held object",
  "undo: a made object, held",
  "undo: a made object, in use",
  "undo: a made object, only something lies in it",
  "undo: a field, no room",
  "undo: a writer without room",

  "preview with a start",
  "preview with an end",
  "preview with an undo",
  "preview with an edit in a run that only it starts",
  "preview with an edit after a request",

  "seen: exactly the last write",
  "seen: its own write is newer",
  "seen: other numbers in one edit",
  "seen: a create above the head",
  "seen: a new field after an undo took one away",
  "not seen: a write by hand",
  "not seen: a write of another run",
  "not seen: a delete",
  "not seen: a point under a new one",
  "not seen: a place under a new order",
  "not seen: a place under a move",
  "not seen: a point under a move",
  "not seen: a place under a delete",
  "not seen: a point under a delete",
  "not seen: and moved",
  "seen: a point beside a new place",
  "seen: an order beside a new point",
  "seen: its own point is newer",
  "seen: its own place is newer",
  "not seen: a field that an undo took away",
  "not seen: a number above the head",
  "not seen: a write in the same group",
  "a person who has seen nothing",

  "held: a point",
  "held: an order",
  "held: a move",
  "held: something inside a held object",
  "held: something around a held object",
  "held: a create into it",
  "held: a create into something inside it",
  "held: a move into it",
  "held: a move out of it",
  "held: beside it",
  "held: put beside it",
  "held: 63 levels below it",
  "held: 63 levels above it",
  "held: after a move in the same group",
  "held: free after a move in the same group",
  "held: a field",
  "held: a delete",
  "held: an object of the same group",
  "held: one of two objects",
  "held: and not seen",
  "held: and a reason of the changes",
  "held: a person changes it",
  "held: an agent changes another object",
  "held: an agent creates it",
  "held: an object that is not there",
  "as many held ids as the limit",

  ...(["changes", "start", "end", "undo"] as const).map(
    (what) => `pass: ${what}, not allowed` as const,
  ),
  ...startRights.map((right) => `pass: a start with only ${right}` as const),
  "pass: an end for somebody else with only canAdmin",
  "pass: an end for somebody else with only canEdit",
  "pass: an own end with only canView",
  "pass: an end of a run that is not open with only canView",
  "pass: not allowed comes before undone",
  "pass: a position above the head",
  "pass: a start exactly from the last Stop",
  "pass: a start from before the last Stop",
  "pass: a start from before the last Stop, in the group of the Stop",
  "pass: a start from before a Stop for somebody else",
  "pass: a start from before an undo of a run that had ended",
  "pass: exactly from the end of access",
  "pass: from before the end of access of somebody else",
  "fault accessEnded beside somebody else",
  "fault accessEnded for an edit that is settled",
  "fault accessEnded for an edit that the group would not take",

  "access ended with runs",
  "access ended with 2 open runs or more",
  "access ended without its open runs",
  "access ended: nothing is open",
  "access ended a second time",
  "access ended while a run of somebody else is open",
  "access ended: an old run goes",
  "access ended: only some of the runs that closed together stay",
  "access ended: then stored",
  "access ended: then forget",
  "access ended: then tooLarge",
  "access ended: then a new core",
  "access ended that ends a preview",
  "fault batchOpen on endAccess",

  "clients forgotten: 1",
  "clients forgotten: 2 or more",
  "clients forgotten: with refusals",
  "clients forgotten: a younger one stays",
  "clients forgotten: one with only refusals stays",
  "clients forgotten: an old one behind a younger one stays",
  "clients forgotten: nobody, at exactly 24 hours",
  "clients forgotten: nobody, because nothing was saved",
  "clients forgotten: ends a preview",
  "clients forgotten: then stored",
  "clients forgotten: then forget",
  "clients forgotten: then tooLarge",
  "clients forgotten: then a new core",
  "load of an entry that forgets clients",
  "load of an entry that forgets a client that is too young",
  "load of an entry that forgets up to a wrong position",
  "fault batchOpen on forgetClients",
  "load of an end of access",
  "ends of access: more than 1",
  "ends of access: ids that JavaScript sorts in another order",
  "ends of access: read while a group is open",
  "ends of access: read while a preview is shown",
  ...endsTurns.map((turn) => `ends of access out of turn: ${turn}` as const),

  "group of 0",
  "group of 1",
  "group of 20 or more",
  "group with only refusals and repeats",
  "refusal held back with an entry",
  "early end",
  "early end: before an edit that opens nothing",
  "early end: before an undo",
  "early end: after an edit that is too much alone",
  "early end: a refused edit counted",
  "early end: without an entry",
  "early end: then stored",
  "early end: then forget",
  "early end: then tooLarge",
  "early end: then a new core",
  "early end: the next group begins with an edit that is too much alone",
  "early end: an agent is held when its edit comes again",
  "no early end: the objects of an edit fill the work",
  "no early end: the entry before it filled the work",
  "no early end: an object twice in a group",
  "no early end: an object that the group made",
  "no early end: a preview",
  "no early end: another undo of a run",
  "early end: before an undo, because of the size of its run",
  "stored",
  "dropped forget",
  "dropped tooLarge",
  "repeated answer in a dropped group",

  "create",
  "create with no fields",
  "set",
  "set a field that nobody wrote",
  "set a field that was set to nothing",
  "set to nothing",
  "set to the same value",
  "set one field twice in an edit",
  "set a field after the first 64",
  "delete",
  "create in a parent",
  "create in a parent from the same edit",
  "set point",
  "set order",
  "move",
  "move into another parent",
  "move to the top",
  "move with something inside",
  "move without from",
  "from at the top is right",
  "from in a parent is right",
  "from after a change of the parent in the same edit",
  ...seenKinds.map((name) => `refused moved: ${name}` as const),
  "the same place again",
  "the same point again",
  "the same order key again",
  "delete with no ancestor",
  "delete with 1 ancestor",
  "delete with 63 ancestors",
  "object on level 64",
  "level 65 by a create",
  "level 65 by a move",
  "level 65 by what is inside a moved object",
  "loop into itself",
  "loop into a child",
  "loop into something deeper",
  "equal order keys under one parent",
  "order key at the limit",
  "point at the limit",
  "create and delete in one edit",
  "create of an id that an earlier group deleted",
  "create of an id that was loaded as deleted",
  "refused after a good change",
  "refusal of a change wins over the entry size",
  "value flag",
  "value whole",
  "value text",
  "value data",
  "empty text",
  "empty data",
  "text at the limit",
  "data at the limit",
  "ids that JavaScript sorts in another order",

  "object at the limit",
  "object 1 above the limit",
  "entry at the limit",
  "entry 1 above the limit",
  "entry with 1,000 changes or more",
  "entry with 4,076 changes",
  "entry with 4,061 writers",
  "entry by an agent",
  "entry with 3 writers or more",
  "entry that replaces what its author wrote",
  "entry that replaces another run of its author",
  "group at the time of the one before",
  "group at an older time",
  "object with 1,014 fields",
  "delete of an object at the limit",

  "load of 0",
  "load of 2 or more",
  "load of 1,000 or more",
  "load of an entry at the limit",
  "load with a number below the floor",
  "load with a number settled as refused",
  "load with a number settled as saved",
  "load with a bad entry after a good one",
  ...damages.map((kind) => `load damaged: ${kind}` as const),

  "preview",
  "preview after a preview",
  "preview of more than 1,000 edits",
  "preview with an edit that is already saved",
  "preview with an edit that has no effect",
  ...treeReasons.map((reason) => `preview refused ${reason}` as const),
  "load that ends a preview",
  "empty load that ends a preview",
  "decide that ends a preview",

  "known saved",
  "known refused",
  "known number reused",
  "known forgotten",
  "known twice",
  "known beside an edit that is open",

  "load that lists ids",
  "preview that lists ids",
  "stored that lists ids",
  "dropped while ids are listed",
  "decide that lists the ids of a preview",
  "group stays unlisted while it is open",
  "preview from before the first answer ends after it",
  "preview ends after an answer",
  "preview with a refused edit that names another object",
  "fault while ids are listed",
  "as many listed ids as the limit",
  "too many listed ids",
  "too many listed ids by a preview",

  "changes: the first of a core",
  "changes: the first of a core for a host with a number",
  "changes: everything on purpose",
  "changes: after a lost answer",
  "changes: after a number that the core never had",
  "changes: number 1 after the largest",
  "changes: nothing",
  "changes: whole and empty",
  "changes: whole with deleted ids on the canvas",
  "changes: objects and removed ids",
  "changes: a removed id that the host never had",
  "changes: an object that is as before",
  "changes: ids that JavaScript sorts in another order",
  "changes: while a group is open",
  "changes: while a preview is shown",
  "changes: after more than one input",

  "new core",
  "new core with an open group that was stored",
  "new core with an open group that was lost",
  "new core after a drop that was stored",
  "new core after a drop that was lost",
  "new core loaded in parts",

  "snapshot: whole in one part",
  "snapshot: whole in more than one part",
  "snapshot: empty",
  "snapshot: a part of a snapshot that goes on",
  "snapshot: an entry came in since it began",
  "snapshot: begun again before its end",
  "snapshot: skipped a part",
  "snapshot: stopped before its end",
  "snapshot: a part after the last one",
  "snapshot: while a group is open",
  "snapshot: while a preview is shown",
  "snapshot: a client on two parts",
  "snapshot: a run on two parts",
  "snapshot: a client with only refusals",
  "snapshot: a client above floor 1",
  "snapshot: a field that went away in an undo",
  "snapshot: a deleted id",
  "snapshot: an open run",
  "snapshot: an ended run",
  "snapshot: an undone run",
  ...earlierKinds.map((kind) => `snapshot: earlier ${kind}` as const),
  "snapshot: only written, a place",
  "snapshot: only written, a point",
  "snapshot: a home with one side of the run",
  "snapshot: a forgotten run",
  "snapshot: a last Stop",
  "snapshot: a last Stop of a run that is forgotten",
  "snapshot: an end of access",
  "snapshot: runs that closed together",
  "snapshot: a field that was not there before a run",
  "opened: with entries after it",
  "opened: with the last group",
  ...misfitNames.map((name) => `opened after a wrong one: ${name}` as const),
  ...cutNames.map((name) => `opened, cut: ${name}` as const),
  ...cutNames.map((name) => `compared, cut: ${name}` as const),
  "opened: fault opening",
  "opened: fault unreadable",
  "opened: fault wrongPosition",
  "opened: fault batchOpen",
  "compared: equal",
  "compared: one other thing",
  "compared: by the core itself",
  "compared: by a core that is behind",
  "compared: while a group is open",
  ...checkTurns.map((turn) => `compared out of turn: ${turn}` as const),
] as const;

export type Case = (typeof cases)[number];

export const notReachable: ReadonlyMap<Case, string> = new Map([
  ["refused canvasFull", "it needs 2^53 - 1 entries"],
  ["refused trapped", "only the host gives it"],
  ["refused otherContent", "only the host gives it"],
  ["refused placeAboveHead", "only the host gives it"],
  ["refused unavailable", "its number is only reserved"],
  ["refused fieldsOnly", "its number is only reserved"],
]);

const sizeOf = ({ document }: Copy, ids: ReadonlyArray<string>): number =>
  ids.reduce((sum, id) => {
    const object = findObject(document, id);

    return object ? sum + objectSize({ ...object, fields: object.fields }) : sum;
  }, 0);

const isKept = ({ reason }: Kept): boolean => reason === KeptReason.held;

type Line = Undo["objects"][number];

interface Around {
  readonly document: Document;
  readonly isCovered: boolean;
  readonly wrote: Run["wrote"];
}

const writerOf = ({ writer }: { readonly writer: Author }): Author => writer;

const isHeldLine = ({ keptFields, placeStays, pointStays, objectStays }: Line): boolean =>
  keptFields.some(isKept) || [placeStays, pointStays, objectStays].includes(KeptReason.held);

const isChangedBy = ({ back, place, point, removed }: Line): boolean =>
  removed || back.length > 0 || place !== undefined || point !== undefined;

const isRefused = ({ settled }: ClientRecord): boolean =>
  settled.length > 0 && settled.every(({ outcome }) => outcome.case !== "saved");

const badNumbers: ReadonlySet<string> = new Set(["number_twice", "number_below_floor"]);

const harmless: ReadonlySet<string> = new Set([
  "none",
  "unknown_field",
  "unknown_inner_field",
  "author_other",
  ...runsAsStored,
]);

export interface Totals {
  readonly counts: ReadonlyMap<Case, number>;
  readonly inputs: number;
  readonly edits: number;
  readonly changes: number;
}

const hasRefusal = ({ settled }: Client): boolean =>
  [...settled.values()].some(({ outcome }) => outcome.case !== "saved");

export class Coverage implements Watcher {
  readonly counts = new Map<Case, number>(cases.map((name) => [name, 0]));
  inputs = 0;
  edits = 0;
  changes = 0;
  #isPreviewed = false;
  #isOfAccess = false;
  #isOfForgetting = false;
  #putBack: ReadonlyArray<Proposal> = [];
  #hasMoreParts = false;
  #isOpen = false;
  #lastHead = 0;
  #lastTime = 0;
  #listing = 0;
  readonly #loadedDeleted = new Set<string>();
  readonly #loadedFloors = new Map<string, number>();
  #groupHead = 0;
  #groupStart: Document = emptyDocument;
  readonly #lastOfRuns = new Map<string, Value>();
  readonly #twice = new Set<string>();
  readonly #madeInGroup = new Set<string>();
  readonly #keepers = new Set<number>();

  startSequence(): void {
    this.#loadedDeleted.clear();
    this.#loadedFloors.clear();
    this.#lastOfRuns.clear();
    this.#twice.clear();
    this.#keepers.clear();
    this.#isPreviewed = false;
    this.#isOfAccess = false;
    this.#isOfForgetting = false;
    this.#putBack = [];
    this.#hasMoreParts = false;
    this.#isOpen = false;
    this.#lastHead = 0;
    this.#lastTime = 0;
    this.#listing = 0;
  }

  totals(): Totals {
    const { counts, inputs, edits, changes } = this;

    return { counts, inputs, edits, changes };
  }

  /** Adds what another thread has seen in its own sequences. */
  add({ counts, inputs, edits, changes }: Totals): void {
    for (const [name, count] of counts) {
      this.counts.set(name, (this.counts.get(name) ?? 0) + count);
    }

    this.inputs += inputs;
    this.edits += edits;
    this.changes += changes;
  }

  missing(): ReadonlyArray<Case> {
    return cases.filter((name) => this.counts.get(name) === 0 && !notReachable.has(name));
  }

  #saw(name: Case, ...when: ReadonlyArray<boolean | undefined>): void {
    if (when.every((is) => is === true)) {
      this.counts.set(name, (this.counts.get(name) ?? 0) + 1);
    }
  }

  readonly restarted: Watcher["restarted"] = (op, before) => {
    if (op.tag !== "restart") {
      this.startSequence();

      return;
    }

    const fate = op.landed ? "stored" : "lost";
    this.#saw("new core");
    this.#saw("access ended: then a new core", this.#isOfAccess);
    this.#saw("clients forgotten: then a new core", this.#isOfForgetting);
    this.#isOfForgetting = false;
    this.#saw("early end: then a new core", this.#putBack.length > 0);
    this.#saw("new core loaded in parts", op.chunk > 0 && before.log.length > op.chunk);

    if (before.open.length > 0) {
      this.#saw(`new core with an open group that was ${fate}`);
    } else if (before.forgotten.length > 0) {
      this.#saw(`new core after a drop that was ${fate}`);
    }

    this.startSequence();
  };

  readonly readOutOfTurn: Watcher["readOutOfTurn"] = (copy, turn, more) => {
    this.#saw("fault readInterrupted");

    if (copy === "changes") {
      const wanted = changesTurns.find((one) => one === turn);

      const isProof = more || wanted === "no_start" || wanted === "past_the_end";

      return wanted && this.#saw(`page of changes out of turn: ${wanted}`, isProof);
    }

    const wanted = badTurns.find((one) => one === turn);

    if (wanted) {
      this.#saw(`page out of turn: ${wanted}`);
    }

    this.#saw("input between two pages, and more would follow", more && turn === "interrupted");
    this.#saw("page skipped, and more would follow", more && turn === "skipped");
    this.#saw("page of another copy, and more would follow", more && turn === "other_copy");
    this.#saw("reading started again, and more would follow", more && turn === "started_again");
    this.#saw(
      "reading of another copy started, and more would follow",
      more && turn === "other_started",
    );
    this.#saw(
      "wrong page asked first, and more would follow",
      more && turn === "after_a_wrong_page",
    );
    this.#saw("page asked again, and more would follow", more && turn === "page_again");
  };

  readonly interrupted: Watcher["interrupted"] = ({ kind, during, bytes }, more) => {
    const strange = decodeCoreInput(bytes).ok ? "unreadable" : "undecodable";
    const input = kind === null ? strange : interrupting.find((name) => name === kind.case);
    const copy = longCopies.find((name) => name === during);

    if (input && copy) {
      this.#saw(`${input} between two pages of ${copy}`, more);
    }
  };

  readonly readEnds: Watcher["readEnds"] = (turn, { confirmed, open }) => {
    this.#saw(`ends of access out of turn: ${turn}`);
    this.#saw("ends of access: read while a group is open", open !== null);
    this.#saw("ends of access: read while a preview is shown", this.#isPreviewed);
    this.#saw("ends of access: more than 1", confirmed.accessEnds.size > 1);
    const isOther = sortsDifferently([...confirmed.accessEnds.keys()].map((id) => ({ id })));
    this.#saw("ends of access: ids that JavaScript sorts in another order", isOther);
  };

  readonly paged: Watcher["paged"] = ({ deletedIds, clients, more }) => {
    this.#saw(
      "page that ends with a deleted id",
      more && deletedIds.length > 0 && clients.length === 0,
    );
  };

  readonly took: Watcher["took"] = (turn, { parts, more, isNew, seen }, entries) => {
    const isPart = parts.length > 0;
    const isGoing = this.#hasMoreParts;
    this.#hasMoreParts = isPart && more;
    this.#saw("snapshot: begun again before its end", isGoing && isNew && turn === "start");
    this.#saw("snapshot: skipped a part", isGoing && turn === "skipped");
    this.#saw("snapshot: stopped before its end", isGoing && turn === "stopped");
    this.#saw("snapshot: a part after the last one", !isGoing && !isPart && turn === "next");
    this.#saw("snapshot: a part of a snapshot that goes on", isGoing && isPart && !isNew);
    this.#saw("snapshot: an entry came in since it began", isPart && !isNew && entries > 0);

    if (!isPart || more) {
      return;
    }

    const read = parts.map((part) => readPart(part)?.items ?? []);
    const items = read.flat();
    const [firstPart] = parts;
    const forgotten = firstPart ? (readPart(firstPart)?.forgottenRun ?? 0) : 0;
    this.#saw("snapshot: a forgotten run", forgotten > 0);
    this.#saw("snapshot: whole in one part", parts.length === 1);
    this.#saw("snapshot: whole in more than one part", parts.length > 1);
    this.#saw("snapshot: empty", items.length === 0);
    const closed = items.flatMap((item) => (item.tag === "run" ? [item.closedAt] : []));
    const isShared = closed.some((at, place) => at > 0 && closed.indexOf(at) !== place);
    this.#saw("snapshot: runs that closed together", isShared);
    const isStop = items.some(({ tag }) => tag === "stop");
    this.#saw("snapshot: a last Stop", isStop);

    const pairs = new Set(
      items.flatMap((item) =>
        item.tag === "run" ? [pairOf(item.author.id, personOf(item.author))] : [],
      ),
    );

    const isForgotten = items.some(
      (item) => item.tag === "stop" && !pairs.has(pairOf(item.agentId, item.personId)),
    );

    this.#saw("snapshot: a last Stop of a run that is forgotten", isForgotten);
    this.#saw(
      "snapshot: an end of access",
      items.some(({ tag }) => tag === "access"),
    );
    const { confirmed, decided } = seen;
    this.#saw("snapshot: while a group is open", decided.head !== confirmed.head);
    this.#saw("snapshot: while a preview is shown", this.#isPreviewed);

    this.#saw("snapshot: a client with only refusals", confirmed.clients.some(isRefused));

    const goesOn = (tag: "client" | "run", inner: "saved" | "earlier"): boolean =>
      read.some(([first, second], at) => {
        const before = read[at - 1]?.findLast((item) => item.tag === tag);

        return first?.tag === tag && second?.tag === inner && same(first, before);
      });

    this.#saw("snapshot: a client on two parts", goesOn("client", "saved"));
    this.#saw("snapshot: a run on two parts", goesOn("run", "earlier"));

    for (const item of items) {
      this.#saw("snapshot: a deleted id", item.tag === "deleted");
      this.#saw("snapshot: a client above floor 1", item.tag === "client" && item.floor > 1);
      const isGone = item.tag === "object" && item.gonePosition > 0;
      this.#saw("snapshot: a field that went away in an undo", isGone);

      if (item.tag === "earlier") {
        const { what } = item;
        this.#saw(`snapshot: earlier ${what.case}`);
        this.#saw("snapshot: only written, a place", what.case === "order" && !what.writer);
        this.#saw("snapshot: only written, a point", what.case === "point" && !what.writer);

        const isHalf =
          what.case === "move" &&
          [what.placeWriter, what.pointWriter].some(({ agent }) => agent?.run === item.run);

        this.#saw("snapshot: a home with one side of the run", isHalf);
      }

      const isNew =
        item.tag === "earlier" && item.what.case === "field" && item.what.before === null;

      this.#saw("snapshot: a field that was not there before a run", isNew);

      if (item.tag === "run") {
        this.#saw("snapshot: an open run", item.stage === RunStage.open);
        this.#saw("snapshot: an ended run", item.stage === RunStage.ended);
        this.#saw("snapshot: an undone run", item.stage === RunStage.undone);
      }
    }
  };

  readonly compared: Watcher["compared"] = ({ by, wrong }, { isWrong, parts }) => {
    this.#saw("compared: equal", !isWrong);
    this.#saw("compared: by the core itself", by === "itself");
    this.#saw("compared: one other thing", isWrong && wrong.tag === "other");
    this.#saw("compared: by a core that is behind", isWrong && wrong.tag === "behind");
    this.#saw("compared: while a group is open", by === "itself" && this.#isOpen);

    if (wrong.tag === "cut") {
      this.#saw(`compared, cut: ${wrong.cut}`, parts.length > 1);
    }

    if (wrong.tag === "turn") {
      this.#saw(
        `compared out of turn: ${wrong.turn}`,
        (parts.length > 0 && isWrong) || wrong.turn === "again",
      );
    }
  };

  readonly wentOn: Watcher["wentOn"] = ({ floor }) => {
    this.#saw("client on two pages");
    this.#saw("client above floor 1 on two pages", floor > 1);
  };

  readonly asked: Watcher["asked"] = ({ after }, held, { watched, confirmed, open }, seen) => {
    const { changes } = seen.output;

    if (!changes) {
      return;
    }

    const { number, whole, objects, removedIds } = changes;
    const isFirst = watched.number === null && this.#listing === 0;
    this.#saw("changes: the first of a core", isFirst);
    this.#saw("changes: the first of a core for a host with a number", isFirst && number > 1);
    const isLiving = watched.number !== null;
    this.#saw("changes: everything on purpose", isLiving && after === "zero");
    this.#saw("changes: after a lost answer", isLiving && whole && after === "own" && number > 1);
    const isNever = watched.number !== null && number > watched.number + 1;
    this.#saw("changes: after a number that the core never had", isNever && whole);
    this.#saw("changes: number 1 after the largest", number === 1 && after === "own" && !whole);
    const isEmpty = objects.length + removedIds.length === 0;
    this.#saw("changes: nothing", isEmpty && !whole);
    this.#saw("changes: whole and empty", isEmpty && whole);
    const isDeleted = whole && confirmed.document.deleted.size > 0;
    this.#saw("changes: whole with deleted ids on the canvas", isDeleted);
    this.#saw("changes: objects and removed ids", objects.length > 0 && removedIds.length > 0);

    if (!whole && after === "own") {
      const isNew = (id: string): boolean => !held.has(id);
      this.#saw("changes: a removed id that the host never had", removedIds.some(isNew));
      const isBefore = objects.some((object) => same(object, held.get(object.id)));
      this.#saw("changes: an object that is as before", isBefore);
      this.#saw("changes: after more than one input", this.#listing > 1);
    }

    const isOther = !whole && sortsDifferently(objects);
    this.#saw("changes: ids that JavaScript sorts in another order", isOther);
    this.#saw("changes: while a group is open", open !== null);
    this.#saw("changes: while a preview is shown", this.#isPreviewed);
    this.#listing = 0;
  };

  #sawListing(kind: CoreInputKind, before: State, after: State): void {
    const { number, listed, previewed } = before.watched;
    const isPreview = kind.case === "preview";

    if (isPreview && kind.value.proposals.length > 0) {
      const applied = after.watched.previewed;
      const isUnlisted = objectIdsOf(kind.value.proposals).some((id) => !applied.has(id));
      this.#saw("preview with a refused edit that names another object", isUnlisted);
    }

    if (number === null) {
      return;
    }

    const isMore = after.watched.listed.size > listed.size;
    this.#listing += isMore ? 1 : 0;
    this.#saw("load that lists ids", kind.case === "load" && isMore);
    this.#saw("preview that lists ids", isPreview && isMore);
    this.#saw("stored that lists ids", kind.case === "stored" && isMore);
    this.#saw("dropped while ids are listed", kind.case === "dropped" && listed.size > 0);
    this.#saw("decide that lists the ids of a preview", kind.case === "decide" && isMore);
    this.#saw(
      "group stays unlisted while it is open",
      kind.case === "decide" && after.open !== null,
    );
    const isLate = [...previewed].some((id) => !listed.has(id));
    this.#saw("preview ends after an answer", isLate);
    this.#saw("preview from before the first answer ends after it", isLate && number === 1);
    const { listedIds } = maxCount;
    this.#saw("as many listed ids as the limit", after.watched.listed.size === listedIds);
    this.#saw("too many listed ids", after.watched.number === null);
    this.#saw("too many listed ids by a preview", isPreview && after.watched.number === null);
  }

  #sawKnown({ confirmed }: State, proposals: ReadonlyArray<OpenEdit>, seen: Seen): void {
    const { known } = seen.output;

    for (const { outcome } of known) {
      this.#saw("known saved", outcome.case === "saved");
      this.#saw("known forgotten", outcome.case === "forgotten");
      this.#saw("undone: known", outcome.case === "undone");
      const reason = outcome.case === "refused" ? outcome.value.reason : null;
      this.#saw("known number reused", reason === RefusalReason.numberReused);
      this.#saw("known refused", reason !== null && reason !== RefusalReason.numberReused);
    }

    const numbers = known.map(({ clientId, editNumber }) => JSON.stringify([clientId, editNumber]));
    this.#saw("known twice", new Set(numbers).size < numbers.length);

    const isOpen = proposals.some(({ edit: { clientId, number } }) => {
      const { floor, settled } = clientOf(confirmed, clientId);

      return number >= floor && !settled.has(number);
    });

    this.#saw("known beside an edit that is open", known.length > 0 && isOpen);
  }

  readonly stepped: Watcher["stepped"] = (whole, sent, before, seen, after) => {
    const op = whole.tag === "interrupt" ? whole.by : whole;
    const { output } = seen;
    this.inputs += 1;
    this.#isOpen = after.open !== null;

    if (op.tag === "late_part") {
      this.#saw("opened: fault wrongPosition", output.fault === Fault.wrongPosition);
      this.#saw("opened: fault batchOpen", output.fault === Fault.batchOpen);
    }

    if (op.tag === "open") {
      this.#saw("opened: fault opening", output.fault === Fault.opening);
      this.#saw("opened: fault unreadable", output.fault === Fault.unreadable);
      this.#saw(
        "opened: with entries after it",
        sent.kind?.case === "load" && output.fault === null,
      );
      const isBad = output.fault === Fault.opening && sent.kind?.case === "decide";
      this.#saw("opened: with the last group", op.landed && sent.opens !== undefined);

      if (op.cut) {
        const isLast = sent.opens !== undefined && sent.kind?.case === "loadPart";
        const last = isLast && sent.kind.value;
        this.#saw(`opened, cut: ${op.cut}`, last && (readPart(last.part)?.number ?? 0) > 0);
      }

      if (op.misfit !== "none") {
        this.#saw(`opened after a wrong one: ${op.misfit}`, isBad);
      }
    }

    if (output.fault !== null) {
      this.#saw(`fault ${nameIn(Fault, faultNames, output.fault)}`);
      this.#saw("fault while a preview is shown", this.#isPreviewed);
      this.#saw("fault while ids are listed", before.watched.listed.size > 0);
      this.#sawFault(op, sent, before.confirmed, output.fault);

      return;
    }

    for (const { outcome } of output.answers) {
      if (outcome.case === "refused") {
        this.#saw(`refused ${nameIn(RefusalReason, reasonNames, outcome.value.reason)}`);
      } else if (outcome.case === "cannotTell") {
        throw new Error("the core said cannotTell, and only the host does");
      } else if (outcome.case !== "unknown") {
        this.#saw(`answer ${outcome.case}`);
      }
    }

    if (sent.kind) {
      this.#sawListing(sent.kind, before, after);
    }

    if (sent.kind?.case === "dropped") {
      const isLater = seen.confirmed.clients.some(
        ({ clientId, floor }) => clientOf(before.decided, clientId).floor > floor,
      );

      this.#saw("dropped group with a later floor", isLater);
    }

    if (sent.kind?.case === "preview") {
      this.#sawKnown(before, sent.kind.value.proposals, seen);
    }

    this.#sawInput(op, sent, before.confirmed, seen);
  };

  #sawOver(copy: Copy, proposals: ReadonlyArray<Proposal>): void {
    const over = proposals.filter((proposal) => isOver(copy, proposal));
    this.#saw("fault accessEnded beside somebody else", over.length < proposals.length);

    const isSettled = ({ edit: { clientId, number } }: Proposal): boolean =>
      clientOf(copy, clientId).settled.has(number);

    this.#saw("fault accessEnded for an edit that is settled", over.some(isSettled));
    const first = proposals.findIndex((proposal) => isOver(copy, proposal));
    const taken = takenBefore(copy, proposals.slice(0, first + 1));
    this.#saw("fault accessEnded for an edit that the group would not take", taken <= first);
  }

  #sawFault(op: Op, { kind, isDamaged }: Sent, copy: Copy, fault: Fault): void {
    if (fault === Fault.accessEnded && kind?.case === "decide") {
      return this.#sawOver(copy, kind.value.proposals);
    }

    if (op.tag === "strange") {
      return this.#saw(`unreadable input: ${op.what}`);
    }

    if (!kind) {
      return;
    }

    if (fault === Fault.batchOpen) {
      if (
        kind.case === "load" ||
        kind.case === "decide" ||
        kind.case === "preview" ||
        kind.case === "endAccess" ||
        kind.case === "forgetClients"
      ) {
        this.#saw(`fault batchOpen on ${kind.case}`);
      }
    } else if (kind.case === "stored" || kind.case === "dropped") {
      if (fault === Fault.noBatch) {
        return this.#saw(`fault noBatch on ${kind.case}`);
      }

      this.#saw(`fault wrongHead on ${kind.case}`);
      this.#saw("head of an older group", kind.value.head === this.#lastHead);
    } else if (op.tag === "load" && kind.case === "load") {
      if (fault === Fault.wrongPosition) {
        this.#saw("fault wrongPosition too low", op.afterOff < 0);
        this.#saw("fault wrongPosition too high", op.afterOff > 0);
        this.#saw("fault wrongPosition with no entries", kind.value.entries.length === 0);
        const isBad = isDamaged && !harmless.has(op.damage);
        this.#saw("fault wrongPosition before badEntry", isBad);
      } else {
        const { entries } = kind.value;
        const fitting = applyFitting(copy, entries);
        this.#saw("load with a bad entry after a good one", fitting.left.length < entries.length);

        if (op.forgetsUpTo !== undefined && op.damage === "none") {
          this.#sawBadForgetting(copy, op.forgetsUpTo, op.savedAt ?? usualTime);
        }

        const isNumber = this.#sawBadNumber(fitting.copy, fitting.left[0]);
        const isLast = fitting.left.length === 1;

        if (isDamaged && isLast && (!isNumber || badNumbers.has(op.damage))) {
          this.#saw(`load damaged: ${op.damage}`);
        }
      }
    }
  }

  #sawBadNumber(copy: Copy, bytes: Uint8Array | undefined): boolean {
    if (!bytes) {
      return false;
    }

    const entry = decodeEntry(bytes);

    if (!entry.ok) {
      return false;
    }

    const { kind } = entry.value;

    if (
      kind.case === "unknown" ||
      kind.case === "accessEnded" ||
      kind.case === "clientsForgotten"
    ) {
      return false;
    }

    const { clientId, number } = kind.value;
    const { floor, settled } = clientOf(copy, clientId);
    const outcome = settled.get(number)?.outcome.case;
    const isBad = number < floor || outcome !== undefined;
    const others = new Map([...copy.clients].filter(([id]) => id !== clientId));

    if (isBad && applyFitting({ ...copy, clients: others }, [bytes]).left.length === 0) {
      this.#saw("load with a number below the floor", number < floor);
      this.#saw("load with a number settled as refused", outcome === "refused");
      this.#saw("load with a number settled as saved", outcome === "saved");
    }

    return isBad;
  }

  #sawForgotten(before: Client["settled"], { settled }: Client): void {
    const gone = [...before].flatMap(([number, one]) => (settled.has(number) ? [] : [one.outcome]));
    const isSaved = gone.some((outcome) => outcome.case === "saved");
    this.#saw("new edit that makes the core forget a saved edit", isSaved);
    const isRefused = gone.some((outcome) => outcome.case === "refused");
    this.#saw("new edit that makes the core forget a refusal", isRefused);
  }

  #sawInput(op: Op, { kind, isDamaged }: Sent, copy: Copy, { output, decided }: Seen): void {
    switch (kind?.case) {
      case "decide": {
        const { savedAt, heldIds } = kind.value;
        const proposals = takenOf(kind.value.proposals, output);
        this.#sawEnd(copy, kind.value, proposals.length, output.toStore !== null);
        this.#saw("as many held ids as the limit", heldIds.length === maxCount.heldIds);

        if (output.toStore) {
          this.#saw("group at the time of the one before", savedAt === this.#lastTime);
          this.#saw("group at an older time", savedAt < this.#lastTime);
          this.#lastTime = savedAt;
        }

        const saved = output.toStore?.entries.length ?? 0;
        const { length } = proposals;
        this.edits += length;
        this.#saw("group of 0", length === 0);
        this.#saw("group of 1", length === 1);
        this.#saw("group of 20 or more", length >= 20);
        this.#saw("group with only refusals and repeats", length > 0 && saved === 0);
        this.#saw("decide that ends a preview", this.#isPreviewed);
        this.#saw("20 clients or more", decided.clients.length >= 20);
        this.#saw("ids that JavaScript sorts in another order", sortsDifferently(decided.objects));
        const isMany = decided.clients.some(({ settled }) => settled.length > 256);
        this.#saw("client with more than 256 settled numbers", isMany);
        const isInFront = decided.clients.slice(0, -1).some(({ settled }) => settled.length > 1000);
        this.#saw("client with more than 1,000 settled numbers in front of another", isInFront);
        this.#saw("more than 1,000 objects", decided.objects.length > 1000);
        this.#sawEdits(copy, { proposals, heldIds }, saved > 0);
        break;
      }

      case "forgetClients":
        this.#sawForgetting(copy, kind.value.savedAt);
        this.#isOfForgetting = output.toStore !== null;
        break;
      case "endAccess":
        this.#sawEndOfAccess(copy, kind.value);
        this.#isOfAccess = true;
        break;
      case "stored":
        this.#saw("stored");
        this.#saw("access ended: then stored", this.#isOfAccess);
        this.#saw("clients forgotten: then stored", this.#isOfForgetting);
        this.#isOfForgetting = false;
        this.#isOfAccess = false;
        this.#saw("early end: then stored", this.#putBack.length > 0);
        this.#lastHead = kind.value.head;
        break;
      case "dropped": {
        const answer = op.tag === "dropped" ? op.answer : "forget";
        this.#saw(`dropped ${answer}`);
        this.#saw(`access ended: then ${answer}`, this.#isOfAccess);
        this.#saw(`clients forgotten: then ${answer}`, this.#isOfForgetting);
        this.#isOfForgetting = false;
        this.#isOfAccess = false;
        this.#saw(`early end: then ${answer}`, this.#putBack.length > 0);

        const isRepeated = output.answers.some(
          ({ outcome }) =>
            outcome.case !== "refused" ||
            outcome.value.reason !== RefusalReason[answer === "forget" ? "unspecified" : answer],
        );

        this.#saw("repeated answer in a dropped group", isRepeated);
        this.#lastHead = kind.value.reason === DropReason.forget ? kind.value.head : 0;
        break;
      }

      case "load": {
        const { length } = kind.value.entries;
        const isEnd = op.tag === "load" && op.ends !== undefined;
        this.#saw("load of an end of access", isEnd);
        const isForgetting = op.tag === "load" && op.forgetsUpTo !== undefined;
        this.#saw("load of an entry that forgets clients", isForgetting);
        this.#saw("load of 0", length === 0);
        this.#saw("load of 2 or more", length >= 2);
        this.#saw("load of 1,000 or more", length >= 1000);
        this.#saw("load of an entry at the limit", kind.value.entries.some(isFullEntry));
        this.#saw("load that ends a preview", this.#isPreviewed);
        this.#saw("empty load that ends a preview", this.#isPreviewed && length === 0);

        for (const { clientId, floor } of decided.clients) {
          this.#loadedFloors.set(clientId, floor);
        }

        for (const id of decided.deletedIds.filter((one) => !copy.document.deleted.has(one))) {
          this.#loadedDeleted.add(id);
        }

        if (op.tag === "load" && isDamaged) {
          this.#saw(`load damaged: ${op.damage}`);
        } else {
          this.#saw("load damaged: none", length > 0);
        }

        break;
      }

      case "preview":
        this.#saw("preview");
        this.#saw("preview after a preview", this.#isPreviewed);
        this.#saw("preview of more than 1,000 edits", kind.value.proposals.length > 1000);
        this.#sawPreview(copy, kind.value.proposals);
        break;
      default:
    }

    this.#isPreviewed = kind?.case === "preview";
  }

  #sawBadForgetting({ clients }: Copy, upTo: number, now: number): void {
    const positions = [...clients.values()].map(lastSavedOf);
    const isPlace = upTo > 0 && positions.includes(upTo);
    this.#saw("load of an entry that forgets up to a wrong position", !isPlace);
    const isYoung = isPlace && withoutClients(clients, upTo, now) === null;
    this.#saw("load of an entry that forgets a client that is too young", isYoung);
  }

  #sawForgetting({ clients }: Copy, now: number): void {
    const upTo = oldUpTo(clients, now);
    const savers = [...clients.values()].filter((client) => lastSavedOf(client) > 0);
    const old = savers.filter((client) => lastSavedOf(client) <= upTo);
    const others = savers.filter((client) => lastSavedOf(client) > upTo);
    const isExact = others.some(({ lastSavedAt }) => now - lastSavedAt === longestMemory);
    const isHidden = others.some(({ lastSavedAt }) => now - lastSavedAt > longestMemory);
    this.#saw("clients forgotten: 1", old.length === 1);
    this.#saw("clients forgotten: 2 or more", old.length > 1);
    this.#saw("clients forgotten: with refusals", old.some(hasRefusal));
    this.#saw("clients forgotten: a younger one stays", upTo > 0 && others.length > 0);
    const isOnlyRefused = upTo > 0 && clients.size > savers.length;
    this.#saw("clients forgotten: one with only refusals stays", isOnlyRefused);
    this.#saw("clients forgotten: an old one behind a younger one stays", isHidden);
    this.#saw("clients forgotten: nobody, at exactly 24 hours", upTo === 0 && isExact);
    this.#saw("clients forgotten: nobody, because nothing was saved", savers.length === 0);
    this.#saw("clients forgotten: ends a preview", this.#isPreviewed);
  }

  #sawEndOfAccess(copy: Copy, { personId, endsRuns }: EndAccess): void {
    const { runs, accessEnds } = copy;
    const own = openRunsOf(runs, personId);
    this.#saw("access ended with runs", endsRuns && own.length > 0);
    this.#saw("access ended with 2 open runs or more", endsRuns && own.length > 1);
    this.#saw("access ended without its open runs", !endsRuns && own.length > 0);
    this.#saw("access ended: nothing is open", own.length === 0);
    this.#saw("access ended a second time", accessEnds.has(personId));
    const open = [...runs.keys()].filter((run) => isOpen(runs, run));
    this.#saw("access ended while a run of somebody else is open", open.length > own.length);
    this.#saw("access ended that ends a preview", this.#isPreviewed);
    const closed = runs.size - open.length;
    const isFull = endsRuns && own.length > 0 && closed + own.length > mostClosedRuns;
    this.#saw("access ended: an old run goes", isFull);
    const isCut = endsRuns && own.length > mostClosedRuns;
    this.#saw("access ended: only some of the runs that closed together stay", isCut);
  }

  #sawPass(copy: Copy, proposal: Proposal, { outcome }: Answer): void {
    const { can, passPosition, sender, edit } = proposal;
    const { kind } = edit.request ?? {};
    const reason = outcome.case === "refused" ? outcome.value.reason : null;
    const isSaved = outcome.case === "saved";
    const { canView, unknown: _, ...rights } = can;
    const all = Object.entries(rights).flatMap(([name, is]) => (is === true ? [name] : []));
    const only = all.length === 1 ? all[0] : undefined;
    const person = personOf(sender);
    this.#saw("pass: a position above the head", isSaved && passPosition > copy.head);
    const ended = copy.accessEnds.get(person);
    this.#saw("pass: exactly from the end of access", isSaved && passPosition === ended);
    const isBeforeOther = [...copy.accessEnds.values()].some((at) => at > passPosition);
    this.#saw("pass: from before the end of access of somebody else", isSaved && isBeforeOther);

    if (reason === RefusalReason.notAllowed) {
      const names = { startRun: "start", endRun: "end", undoRun: "undo", unknown: "changes" };
      this.#saw(`pass: ${what(kind ? names[kind.case] : "changes")}, not allowed`);
      const target = kind?.case === "undoRun" ? copy.runs.get(kind.value.run) : undefined;
      this.#saw("pass: not allowed comes before undone", target?.state.tag === "undone");
    }

    if (kind?.case === "endRun") {
      const target = copy.runs.get(kind.value.run);
      const isOther = target !== undefined && personOf(target.author) !== person;
      const isOnlyView = canView && all.length === 0;
      this.#saw(
        "pass: an end for somebody else with only canAdmin",
        isSaved && isOther && only === "canAdmin",
      );
      this.#saw(
        "pass: an end for somebody else with only canEdit",
        isSaved && isOther && only === "canEdit",
      );
      this.#saw("pass: an own end with only canView", isSaved && isOnlyView);
      const isClosed = reason === RefusalReason.runEnded;
      this.#saw("pass: an end of a run that is not open with only canView", isClosed && isOnlyView);
    }

    if (kind?.case !== "startRun") {
      return;
    }

    const right = startRights.find((name) => name === only);

    if (right && isSaved) {
      this.#saw(`pass: a start with only ${right}`);
    }

    const stop = lastStopOf(copy, sender);
    this.#saw("pass: a start exactly from the last Stop", isSaved && passPosition === stop);
    const isBefore = reason === RefusalReason.startNeedsNewPass;
    this.#saw("pass: a start from before the last Stop", isBefore);
    this.#saw(
      "pass: a start from before the last Stop, in the group of the Stop",
      isBefore && stop > this.#groupHead,
    );

    const isOtherStop = [...copy.lastStops.values()].some(
      ({ position }) => position > passPosition,
    );

    this.#saw("pass: a start from before a Stop for somebody else", isSaved && isOtherStop);

    const isUndone = [...copy.runs.values()].some(
      ({ author, state }) =>
        state.tag === "undone" &&
        state.position > passPosition &&
        author.id === sender.id &&
        personOf(author) === person,
    );

    this.#saw("pass: a start from before an undo of a run that had ended", isSaved && isUndone);
  }

  #sawEnd(
    start: Copy,
    { proposals, heldIds }: Pick<Decide, "proposals" | "heldIds">,
    taken: number,
    hasEntry: boolean,
  ): void {
    const held = new Set(heldIds);
    const work = new Work(start.document);
    const opened = new Set<string>();
    const wasPutBack = this.#putBack.length > 0;
    const next = proposals[taken];
    let copy = start;
    let isRefused = false;

    for (const [at, { edit }] of proposals.slice(0, taken + 1).entries()) {
      const { runs, document } = copy;
      const before = work.sum;
      const opening = work.with(edit, runs);

      const ids = edit.changes.flatMap(({ kind }) =>
        "value" in kind ? [kind.value.objectId] : [],
      );

      const run = edit.request?.kind.case === "undoRun" && runs.get(edit.request.kind.value.run);

      if (at === taken) {
        this.#saw("early end");
        this.#saw("early end: before an edit that opens nothing", opening === before);
        this.#saw("early end: before an undo", run !== false && run !== undefined);
        const size = run ? sizeOfRun(run).bytes : 0;
        this.#saw(
          "early end: before an undo, because of the size of its run",
          size > 0 && opening - size <= mostWork,
        );
        this.#saw("early end: a refused edit counted", isRefused);
        this.#saw("early end: without an entry", !hasEntry);
        break;
      }

      const isAlone = at === 0 && opening > mostWork;
      this.#saw("early end: after an edit that is too much alone", isAlone && next !== undefined);
      this.#saw(
        "early end: the next group begins with an edit that is too much alone",
        isAlone && wasPutBack,
      );

      const isFull = opening === mostWork;
      this.#saw("no early end: the objects of an edit fill the work", isFull && opening > before);
      this.#saw("no early end: the entry before it filled the work", isFull && opening === before);

      const isLast = at === proposals.length - 1;
      const isTwice = ids.some((id) => opened.has(id) && start.document.objects.has(id));
      this.#saw("no early end: an object twice in a group", isTwice);
      const isMade = ids.some((id) => document.objects.has(id) && !start.document.objects.has(id));
      this.#saw("no early end: an object that the group made", isMade);
      const isLarge = sizeOf(start, [...start.document.objects.keys()]) > mostWork;
      const isUndone = run && run.state.tag === "undone";
      this.#saw("no early end: another undo of a run", isLarge && isUndone && !isLast);

      const proposal = proposals[at];
      const decided = proposal && decideEdit(copy, proposal, { held });

      if (decided) {
        const { outcome } = decided.answer;
        const isIt = outcome.case === "refused";
        isRefused ||= isIt && opening > before;
        const isHeld = isIt && outcome.value.reason === RefusalReason.held;
        const isAgain = this.#putBack.some((one) => same(one.edit.digest, edit.digest));
        this.#saw("early end: an agent is held when its edit comes again", isHeld && isAgain);
        work.take(edit, runs, decided.entry);
        ({ copy } = decided);
      }

      ids.forEach((id) => opened.add(id));
    }

    this.#putBack = proposals.slice(taken);
  }

  #sawPreview(start: Copy, proposals: ReadonlyArray<OpenEdit>): void {
    let copy = start;
    let isAfterRequest = false;
    const work = new Work(start.document);
    const { head } = start;

    for (const [at, proposal] of proposals.entries()) {
      const { clientId, number, digest, changes, run, request } = proposal.edit;
      const settled = clientOf(start, clientId).settled.get(number);
      const isSaved = settled?.outcome.case === "saved" && same(settled.digest, digest);
      const decided = decideEdit(copy, proposal, { isGuess: true });
      const isSettled = decided.answer.outcome.case === "saved" && !isSaved;
      this.#saw("preview with a start", isSettled && request?.kind.case === "startRun");
      this.#saw("preview with an end", isSettled && request?.kind.case === "endRun");
      this.#saw("preview with an undo", isSettled && request?.kind.case === "undoRun");
      const isInGuess = isAfterRequest && !start.runs.has(run) && run > head && run <= head + at;
      this.#saw("preview with an edit in a run that only it starts", isInGuess && !request);
      const isEdit = changes.length > 0 && decided.entry !== undefined;
      this.#saw("preview with an edit after a request", isAfterRequest && isEdit);
      isAfterRequest ||= isSettled && request !== undefined;
      this.#saw("preview with an edit that is already saved", isSaved);
      this.#saw("preview with an edit that has no effect", !isSaved && !decided.entry);
      const isLater = Math.min(proposal.oldestOpenEdit, number) > clientOf(copy, clientId).floor;
      this.#saw("preview that raises a floor", isLater && isEdit);
      const isRequest = isSettled && request !== undefined;
      this.#saw("preview with a request that has a later floor", isLater && isRequest);
      const { outcome } = decided.answer;

      for (const reason of treeReasons) {
        const isIt = outcome.case === "refused" && outcome.value.reason === RefusalReason[reason];
        this.#saw(`preview refused ${reason}`, isIt && !settled);
      }

      this.#saw(
        "no early end: a preview",
        work.with(proposal.edit, copy.runs) > mostWork && isEdit,
      );
      work.take(proposal.edit, copy.runs, decided.entry);
      copy = decided.copy;
    }
  }

  #sawDeletedAgain({ document }: Copy, changes: ReadonlyArray<Change>): void {
    for (const { kind } of changes) {
      if (kind.case === "create" && document.deleted.has(kind.value.objectId)) {
        const isLoaded = this.#loadedDeleted.has(kind.value.objectId);
        this.#saw("create of an id that was loaded as deleted", isLoaded);
        this.#saw("create of an id that an earlier group deleted", !isLoaded);
      }
    }
  }

  #sawEdits(
    start: Copy,
    { proposals, heldIds }: Pick<Decide, "proposals" | "heldIds">,
    isHeldBack: boolean,
  ): void {
    const held = new Set(heldIds);
    let copy = start;
    this.#groupHead = start.head;
    this.#madeInGroup.clear();
    const inGroup = new Map<string, Proposal>();

    for (const proposal of proposals) {
      const { edit, oldestOpenEdit } = proposal;
      const { clientId, number, digest } = edit;
      const { floor, settled } = clientOf(copy, clientId);
      const first = settled.get(number);
      const numbers = [...settled.keys()];
      const decided = decideEdit(copy, proposal, { held });
      const isRaised = clientOf(decided.copy, clientId).floor > floor;
      const key = JSON.stringify([clientId, number]);
      const twin = inGroup.get(key);
      const { outcome } = decided.answer;
      const isRefused = outcome.case === "refused";

      if (isRefused && outcome.value.reason === RefusalReason.objectDeleted) {
        this.#sawDeletedAgain(start, edit.changes);
      }

      this.changes += edit.changes.length;
      this.#saw("refusal held back with an entry", isHeldBack && isRefused);
      this.#saw("oldest open number above the edit's number", oldestOpenEdit > number);
      this.#saw("largest number", number === lastNumber);
      this.#saw("resend below the floor", number < floor);
      const loadedFloor = this.#loadedFloors.get(clientId) ?? 1;
      this.#saw("forgotten because of a loaded entry", number < floor && floor === loadedFloor);
      const wanted = Math.min(oldestOpenEdit, number);

      if (first && same(first.digest, digest)) {
        this.#saw("resend at the floor", number === floor);
        this.#saw("resend above the floor", number > floor);
        this.#saw("resend of a saved edit", first.outcome.case === "saved");
        this.#saw("resend of a refused edit", first.outcome.case === "refused");
        this.#saw("resend with a later floor", wanted > floor);
        this.#saw("resend in the same group", twin !== undefined);
        const isOther = twin !== undefined && !same(twin.edit.changes, edit.changes);
        this.#saw("resend with other changes and the same digest", isOther);
      } else if (first) {
        const wouldErase = numbers.some((other) => other < Math.min(oldestOpenEdit, number));
        const isEndSame = same(first.digest.slice(-2), digest.slice(-2));
        this.#saw("reused number with a digest that ends the same", isEndSame);
        this.#saw("reused number with a floor that would erase answers", wouldErase);
      } else if (number >= floor) {
        const isLower = numbers.some((other) => other > number);
        this.#saw("new edit that raises the floor", isRaised);
        this.#saw("request that raises the floor", isRaised && edit.request !== undefined);
        const isSunk = decided.entry !== undefined && wanted < floor;
        this.#saw("new edit with a floor below the one of its client", isSunk);
        this.#sawForgotten(settled, clientOf(decided.copy, clientId));
        this.#saw("refusal with a later floor", isRefused && wanted > floor);
        this.#saw("undone with a later floor", outcome.case === "undone" && wanted > floor);
        this.#saw("number with a gap before it", number > Math.max(0, ...numbers) + 1);
        this.#saw("number lower than one already settled", isLower);
        this.#sawNew(copy, proposal, decided, held);
      }

      const isShared = [...copy.clients].some(
        ([other, { settled: theirs }]) =>
          other !== clientId && same(theirs.get(number)?.digest, digest),
      );

      this.#saw("same number and digest from two clients", isShared);
      inGroup.set(key, proposal);
      copy = decided.copy;
    }
  }

  #sawNew(
    copy: Copy,
    proposal: Proposal,
    decided: ReturnType<typeof decideEdit>,
    held: ReadonlySet<string>,
  ): void {
    const { sender, edit } = proposal;
    const { outcome } = decided.answer;
    const author = authorOf(sender, edit, copy.head + 1);

    this.#sawPass(copy, proposal, decided.answer);
    this.#sawSeen(copy, author, proposal, outcome);
    this.#sawHeld(copy, proposal, outcome, held);

    if (decided.entry) {
      this.#sawRequest(copy, author, decided.entry, held);

      for (const { kind } of storedIn(decided.entry)) {
        if (kind.case === "fieldSet") {
          const { objectId, field } = kind.value;
          const { fields } = copy.document.objects.get(objectId) ?? {};
          const isBefore = (name: string): boolean => byBytes(name, field.name) < 0;

          const isLate =
            fields?.has(field.name) && [...fields.keys()].filter(isBefore).length >= 64;

          this.#saw("set a field after the first 64", isLate);
        }
      }

      this.#sawTree(copy.document, author, edit.changes);

      return this.#sawEntry(decided.entry);
    }

    if (outcome.case === "undone") {
      const { run } = edit;
      this.#saw("undone: asked again in the same group", outcome.value.position > this.#groupHead);
      this.#saw("undone: the acting run is not open", run !== 0 && !isActing(copy, author));
    }

    if (outcome.case !== "refused") {
      return;
    }

    const { reason } = outcome.value;

    if (reason === RefusalReason.unknownKind) {
      return this.#sawUnknown(proposal);
    }

    if (reason === RefusalReason.runEnded) {
      return this.#sawNotOpen(copy, author, edit);
    }

    if (edit.request) {
      return this.#saw("undo refused, too old", reason === RefusalReason.runTooOld);
    }

    if (reason === RefusalReason.held) {
      return;
    }

    if (reason === RefusalReason.runFull) {
      return this.#sawFull(copy, author, edit);
    }

    const last = edit.changes.at(-1);

    if (reason === RefusalReason.objectTooLarge && last?.kind.case === "create") {
      const size = objectSize({ ...last.kind.value, id: last.kind.value.objectId });
      this.#saw("object 1 above the limit", size === maxSize.canvasObject + 1);
    }

    const all = applyChanges(copy.document, edit.changes, author, copy.head + 1);

    if (reason === RefusalReason.editTooLarge && all.tag === "changed") {
      this.#saw("entry 1 above the limit", changesSize(all.stored) === maxSize.entry + 1);
    }

    if (all.tag === "refused") {
      this.#sawRefusedPlace(copy.document, author, edit.changes, all.reason);
    }

    if (all.tag === "refused" && edit.changes.length > 1) {
      const start = applyChanges(copy.document, edit.changes.slice(0, -1), author, copy.head + 1);

      if (start.tag !== "changed") {
        return;
      }

      this.#saw("refused after a good change");
      const isLarge = changesSize(start.stored) > maxSize.entry;
      this.#saw("refusal of a change wins over the entry size", isLarge);
    }
  }

  #sawRefusedPlace(
    start: Document,
    author: Author,
    changes: ReadonlyArray<Change>,
    reason: RefusalReason,
  ): void {
    let document = start;

    for (const change of changes) {
      const { kind } = change;
      const next = applyChanges(document, [change], author, 1);

      if (next.tag === "changed") {
        document = next.document;
        continue;
      }

      if (reason === RefusalReason.moved) {
        const name = seenKinds.find((one) => one === kind.case);

        return name && this.#saw(`refused moved: ${name}`);
      }

      if (reason === RefusalReason.tooDeep) {
        this.#saw("level 65 by a create", kind.case === "create");
        const isMove = kind.case === "move";
        const parentId = isMove ? kind.value.place.parentId : "";
        const isInside = isMove && levelOf(document, parentId) < 64;
        this.#saw("level 65 by a move", isMove && !isInside);
        this.#saw("level 65 by what is inside a moved object", isInside);
      }

      if (reason === RefusalReason.wouldLoop && kind.case === "move") {
        const { objectId, place } = kind.value;
        const parent = document.objects.get(place.parentId)?.place.parentId;
        this.#saw("loop into itself", place.parentId === objectId);
        this.#saw("loop into a child", parent === objectId);
        this.#saw("loop into something deeper", place.parentId !== objectId && parent !== objectId);
      }

      return;
    }
  }

  #sawTree(start: Document, author: Author, changes: ReadonlyArray<Change>): void {
    const document = draftOf(start);
    const created = new Set<string>();
    const moved = new Set<string>();

    for (const change of changes) {
      const { kind } = change;

      if (kind.case === "unknown") {
        return;
      }

      const { objectId } = kind.value;
      const before = document.objects.get(objectId);
      const hasChild = (document.children.get(objectId)?.size ?? 0) > 0;
      const level = kind.case === "delete" ? levelOf(document, objectId) : 0;

      if (!applyTo(document, change, author)) {
        return;
      }

      if (kind.case === "setField") {
        continue;
      }

      if (kind.case === "create" || kind.case === "move") {
        const { place, point } = kind.value;
        const isIn = place.parentId !== "";
        this.#sawPlace(document, objectId, place);
        this.#sawPoint(point);
        this.#saw("create in a parent", kind.case === "create" && isIn);
        const isNew = kind.case === "create" && created.has(place.parentId);
        this.#saw("create in a parent from the same edit", isNew);
      }

      if (kind.case === "create") {
        created.add(objectId);
      } else if (before) {
        this.#sawFrom(before.place.parentId, kind.value.from, moved.has(objectId));
      }

      if (kind.case === "move" && before) {
        const { place, point } = kind.value;
        const isOther = place.parentId !== before.place.parentId;
        this.#saw("move");
        this.#saw("move into another parent", isOther && place.parentId !== "");
        this.#saw("move to the top", isOther && place.parentId === "");
        this.#saw("move without from", kind.value.from === undefined);

        this.#saw("move with something inside", hasChild);
        this.#saw("the same place again", same(place, before.place) && same(point, before.point));
        moved.add(objectId);
      }

      if (kind.case === "setPoint") {
        this.#saw("set point");
        this.#saw("the same point again", same(kind.value.point, before?.point));
        this.#sawPoint(kind.value.point);
      }

      if (kind.case === "setOrder") {
        this.#saw("set order");
        this.#saw("the same order key again", same(kind.value.order, before?.place.order));
        const place = document.objects.get(objectId)?.place;

        if (place) {
          this.#sawPlace(document, objectId, place);
        }
      }

      if (kind.case === "delete") {
        this.#saw("delete with no ancestor", level === 1);
        this.#saw("delete with 1 ancestor", level === 2);
        this.#saw("delete with 63 ancestors", level === 64);
      }
    }
  }

  #sawFrom(parentId: string, from: From | undefined, isMoved: boolean): void {
    this.#saw("from at the top is right", from !== undefined && parentId === "");
    this.#saw("from in a parent is right", from !== undefined && parentId !== "");
    const isLate = from !== undefined && isMoved;
    this.#saw("from after a change of the parent in the same edit", isLate);
  }

  #sawPlace(document: Document, objectId: string, { parentId, order }: Place): void {
    this.#saw("object on level 64", levelOf(document, objectId) === 64);
    this.#saw("order key at the limit", order.length === maxCount.orderKey);

    const isEqual = [...document.objects].some(
      ([id, { place }]) =>
        id !== objectId && place.parentId === parentId && same(place.order, order),
    );

    this.#saw("equal order keys under one parent", isEqual);
  }

  #sawPoint({ x, y }: Point): void {
    this.#saw("point at the limit", Math.abs(x) === farthest || Math.abs(y) === farthest);
  }

  #sawHeldTree(
    { document }: Copy,
    { edit }: Proposal,
    reason: number | null,
    held: ReadonlySet<string>,
  ): void {
    const { isInside, isCovered } = coverOf(document, held);
    const before = coverOf(this.#groupStart, held);
    const [only] = edit.changes;

    if (!only || only.kind.case === "unknown" || edit.changes.length > 1) {
      return;
    }

    const { kind } = only;
    const { objectId } = kind.value;
    const isOnIt = kind.case !== "create" && isCovered(objectId);
    const isPut = kind.case === "create" || kind.case === "move";
    const into = isPut ? kind.value.place.parentId : "";
    const isInto = isInside(into);
    const from = document.objects.get(objectId)?.place.parentId ?? "";

    if (reason === RefusalReason.held) {
      this.#saw("held: a point", kind.case === "setPoint");
      this.#saw("held: an order", kind.case === "setOrder");
      this.#saw("held: a move", kind.case === "move" && !isInto);
      this.#saw("held: a create into it", kind.case === "create" && held.has(into));
      this.#saw("held: a create into something inside it", !held.has(into) && !isOnIt);
      this.#saw("held: a move into it", kind.case === "move" && isInto && !isOnIt);
      const isOut = kind.case === "move" && held.has(from) && !held.has(objectId) && !isInto;
      this.#saw("held: a move out of it", isOut);
      const isBelow = isOnIt && isInside(objectId) && !held.has(objectId);
      const isAbove = isOnIt && !isInside(objectId);
      this.#saw("held: something inside a held object", isBelow);
      this.#saw("held: something around a held object", isAbove);
      const depth = isOnIt ? levelOf(document, objectId) : 0;

      const isHeldOn = (level: number): boolean =>
        [...held].some((id) => document.objects.has(id) && levelOf(document, id) === level);

      this.#saw("held: 63 levels below it", isBelow && depth === 64 && isHeldOn(1));
      this.#saw("held: 63 levels above it", isAbove && depth === 1 && isHeldOn(64));
      this.#saw("held: after a move in the same group", isOnIt && !before.isCovered(objectId));
    }

    if (reason === null) {
      const isFreed = kind.case !== "create" && before.isCovered(objectId);
      this.#saw("held: free after a move in the same group", isFreed);
      const isBeside = [...held].some((id) => document.objects.get(id)?.place.parentId === from);
      this.#saw("held: beside it", from !== "" && isBeside);
      this.#saw("held: put beside it", isPut && isCovered(into));
    }
  }

  #sawHeld(
    copy: Copy,
    proposal: Proposal,
    outcome: Answer["outcome"],
    held: ReadonlySet<string>,
  ): void {
    const { objects } = copy.document;
    const isAgent = proposal.sender.agent !== undefined;
    const isSaved = outcome.case === "saved";
    const reason = outcome.case === "refused" ? outcome.value.reason : null;

    const named = proposal.edit.changes.flatMap(({ kind }) =>
      kind.case === "unknown" ? [] : [{ id: kind.value.objectId, by: kind.case }],
    );

    const old = named.filter(({ id, by }) => by !== "create" && objects.has(id));
    const cover = coverOf(copy.document, held);
    const stopped = old.filter(({ id }) => cover.isCovered(id));

    if (copy.head === this.#groupHead) {
      this.#groupStart = copy.document;
    }

    if (isAgent && held.size > 0) {
      this.#sawHeldTree(copy, proposal, reason, held);
    }

    if (reason === RefusalReason.held) {
      this.#saw(
        "held: a field",
        stopped.length > 0 && stopped.every(({ by }) => by === "setField"),
      );
      this.#saw("held: a delete", stopped.length > 0 && stopped.every(({ by }) => by === "delete"));
      const isNew = stopped.some(({ id }) => this.#madeInGroup.has(id));
      this.#saw("held: an object of the same group", isNew);
      this.#saw("held: one of two objects", new Set(old.map(({ id }) => id)).size > stopped.length);
      const other = decideEdit(copy, proposal).answer.outcome;
      const next = other.case === "refused" ? other.value.reason : null;
      this.#saw("held: and not seen", next === RefusalReason.changed);
      const isOfChanges = next !== null && next !== RefusalReason.changed;
      this.#saw("held: and a reason of the changes", isOfChanges);
    }

    const names = named.some(({ id }) => held.has(id));
    this.#saw("held: a person changes it", isSaved && !isAgent && stopped.length > 0);
    const isFree = isSaved && isAgent && held.size > 0 && named.length > 0;
    this.#saw("held: an agent changes another object", isFree && !names);
    this.#saw("held: an agent creates it", isFree && names);
    const isGone = reason === RefusalReason.objectDeleted || reason === RefusalReason.objectMissing;
    this.#saw("held: an object that is not there", isAgent && isGone && names);

    if (isSaved) {
      for (const { id, by } of named) {
        this.#madeInGroup.add(by === "create" ? id : "");
      }
    }
  }

  #sawSeenPlace(
    object: HeldObject,
    kind: Exclude<Change["kind"], { readonly case: "create" | "unknown" }>,
    { author, seenUpTo, isSaved }: { author: Author; seenUpTo: number; isSaved: boolean },
  ): void {
    const isPlaceNew = object.placeAt > seenUpTo;
    const isPointNew = object.pointAt > seenUpTo;
    const isPlace = isPlaceNew && !sameAuthor(object.placeWriter, author);
    const isPoint = isPointNew && !sameAuthor(object.pointWriter, author);

    if (isSaved) {
      this.#saw("seen: a point beside a new place", kind.case === "setPoint" && isPlace);
      this.#saw("seen: an order beside a new point", kind.case === "setOrder" && isPoint);
      this.#saw("seen: its own point is newer", kind.case === "setPoint" && isPointNew);
      this.#saw("seen: its own place is newer", kind.case === "setOrder" && isPlaceNew);

      return;
    }

    const isOther = [...object.fields.values()].some(({ at }) => at > seenUpTo);
    const isDelete = kind.case === "delete" && !isOther;
    this.#saw("not seen: a point under a new one", kind.case === "setPoint");
    this.#saw("not seen: a place under a new order", kind.case === "setOrder");
    this.#saw("not seen: a place under a move", kind.case === "move" && !isPoint);
    this.#saw("not seen: a point under a move", kind.case === "move" && !isPlace);
    this.#saw("not seen: a place under a delete", isDelete && isPlace && !isPoint);
    this.#saw("not seen: a point under a delete", isDelete && isPoint && !isPlace);
    const from = kind.case === "setField" ? undefined : kind.value.from;
    this.#saw("not seen: and moved", from && from.parentId !== object.place.parentId);
  }

  #sawSeen(
    { head, document }: Copy,
    author: Author,
    { edit }: Proposal,
    outcome: Answer["outcome"],
  ): void {
    const isSaved = outcome.case === "saved";
    const isRefused = outcome.case === "refused" && outcome.value.reason === RefusalReason.changed;

    if (edit.changes.length === 0 || !(isSaved || isRefused)) {
      return;
    }

    for (const { kind, seenUpTo } of edit.changes) {
      if (kind.case === "create" || kind.case === "unknown") {
        this.#saw("seen: a create above the head", isSaved && author.agent && seenUpTo > head);
        continue;
      }

      const object = document.objects.get(kind.value.objectId);
      const field = kind.case === "setField" && object?.fields.get(kind.value.field.name);

      if (!object) {
        continue;
      }

      const by = field && !sameAuthor(field.writer, author) ? field : null;

      if (author.agent && edit.changes.length === 1 && seenUpTo <= head) {
        this.#sawSeenPlace(object, kind, { author, seenUpTo, isSaved });
      }

      if (isSaved) {
        const isLate = field && field.at > seenUpTo;
        this.#saw("a person who has seen nothing", !author.agent && by !== null && isLate);
        const isGone = author.agent && kind.case === "setField" && !field && object.goneAt > 0;
        this.#saw("seen: a new field after an undo took one away", isGone);
        this.#saw("seen: exactly the last write", author.agent && by?.at === seenUpTo);
        this.#saw("seen: its own write is newer", author.agent && field && !by && isLate);
        continue;
      }

      const isLate = by !== null && by.at > seenUpTo;
      const isAbove = seenUpTo > head;
      this.#saw("not seen: a number above the head", isAbove);
      this.#saw("not seen: a write by hand", isLate && !by.writer.agent);
      this.#saw("not seen: a write of another run", isLate && by.writer.agent !== undefined);
      this.#saw("not seen: a write in the same group", isLate && by.at > this.#groupHead);
      this.#saw("not seen: a delete", kind.case === "delete" && !isAbove);
      const isGone = kind.case === "setField" && !field && object.goneAt > seenUpTo;
      this.#saw("not seen: a field that an undo took away", isGone);
    }

    const numbers = new Set(edit.changes.map(({ seenUpTo }) => seenUpTo));
    this.#saw("seen: other numbers in one edit", isSaved && author.agent && numbers.size > 1);
  }

  #sawUnknown({ sender, edit }: Proposal): void {
    const { changes, run, request } = edit;
    const hasChange = changes.some(({ kind }) => kind.case === "unknown");
    const isPlain = !hasUnknownPart(edit);
    this.#saw("unknown kind of change", hasChange);
    this.#saw("unknown kind of value", !hasChange && !request && hasUnknownKind(edit));
    this.#saw("unknown field only", !request && !hasUnknownKind(edit));
    const isNothing = changes.length === 0 && !request;
    this.#saw("no changes, only an unknown field", isNothing);

    if (!request) {
      return;
    }

    const { kind } = request;
    const isReason = kind.case === "endRun" && hasUnknownKind(request);
    this.#saw("unknown kind of request", kind.case === "unknown");
    this.#saw("unknown reason for an end", isReason);
    this.#saw("unknown field in a request", !hasUnknownKind(request) && hasUnknownPart(request));
    this.#saw("changes and a request", isPlain && changes.length > 0);
    const isStart = isPlain && changes.length === 0 && kind.case === "startRun";
    this.#saw("start by hand", isStart && !sender.agent);
    this.#saw("start that names a run", isStart && sender.agent !== undefined && run !== 0);
  }

  #sawNotOpen({ runs }: Copy, author: Author, { run, request }: Edit): void {
    const acting = runs.get(run);
    const isMine = acting !== undefined && sameAuthor(acting.author, author);

    if (author.agent ? isMine && acting.state.tag === "open" : run === 0) {
      const target = request?.kind.case === "endRun" ? runs.get(request.kind.value.run) : undefined;
      this.#saw("end of a run that is not there", target === undefined);
      this.#saw("end of a run that has ended", target?.state.tag === "ended");
      this.#saw("end of a run that is undone", target?.state.tag === "undone");

      return;
    }

    this.#saw("acting: by hand with a run", !author.agent);

    if (!author.agent) {
      return;
    }

    this.#saw("acting: an agent without a run", run === 0);
    this.#saw("acting: a run that is not there", run !== 0 && !acting);
    this.#saw("acting: a run that has ended", isMine && acting.state.tag === "ended");
    this.#saw("acting: a run that is undone", isMine && acting.state.tag === "undone");
    const isOpen = acting?.state.tag === "open";
    const isSamePerson = acting?.author.agent?.personId === author.agent.personId;
    const isSameAgent = acting?.author.id === author.id;
    this.#saw("acting: a run of another agent", isOpen && isSamePerson && !isSameAgent);
    this.#saw("acting: a run for another person", isOpen && isSameAgent && !isSamePerson);
  }

  #sawFull(copy: Copy, author: Author, edit: Edit): void {
    const all = applyChanges(copy.document, edit.changes, author, copy.head + 1);

    if (all.tag === "changed") {
      const runs = noteChanges(copy.runs, all.writers, all.stored, copy.head + 1);
      const run = runs.get(author.agent?.run ?? 0);
      const size = run ? sizeOfRun(run) : { bytes: 0, items: 0 };
      this.#saw("edit refused, the run is full of items", size.items === undoLimit.items + 1);
      this.#saw("edit refused, the run is full of bytes", size.bytes === undoLimit.bytes + 1);
    }
  }

  #sawRequest(
    copy: Copy,
    author: Author,
    { writers, kind }: NewEntry,
    held: ReadonlySet<string>,
  ): void {
    const { runs } = copy;
    const acting = author.agent?.run ?? 0;
    this.#saw(
      "acting: a run that started in the same group",
      acting > this.#groupHead && kind.case !== "runStarted",
    );

    switch (kind.case) {
      case "runStarted":
        this.#saw("run started");
        this.#saw(
          "run started that knows how many objects it plans",
          kind.value.plannedObjects > 0,
        );
        break;
      case "runEnded": {
        const { run, reason } = kind.value;
        this.#saw("run ended: finished", reason === RunEnd.finished);
        this.#saw("run ended: stopped", reason === RunEnd.stopped);
        this.#saw("run ended: failed", reason === RunEnd.failed);
        this.#saw("end of a run of somebody else", acting !== run && author.agent !== undefined);
        break;
      }

      case "accessEnded":
      case "clientsForgotten":
        break;
      case "undo": {
        const { run } = kind.value;
        const { state } = runs.get(run) ?? {};
        this.#saw("undo");
        this.#saw("undo of an open run", state?.tag === "open");
        this.#saw("undo of a run that has ended", state?.tag === "ended");
        this.#saw("undo by hand", !author.agent);
        this.#saw("undo by an agent in another run", author.agent && acting !== run);
        this.#saw("undo by an agent in the run itself", acting === run);
        this.#saw("undo of a run that started in the same group", run > this.#groupHead);
        this.#sawUndo(copy, writers, kind.value, held);
        break;
      }

      case "edit": {
        const isOld = [...runs.values()].filter(({ state }) => state.tag !== "open").length;
        const isFirst = acting > 0 && acting === Math.min(...runs.keys());
        this.#saw("an old open run keeps its record", isFirst && isOld >= mostClosedRuns);
        break;
      }

      case "unknown":
    }
  }

  #sawUndo(
    { document, runs }: Copy,
    writers: ReadonlyArray<Author>,
    undo: Undo,
    held: ReadonlySet<string>,
  ): void {
    const { run, objects, returned } = undo;
    const back = objects.flatMap((line) => line.back);
    const isAnyBack = objects.some(isChangedBy) || returned.length > 0;
    this.#saw("undo with nothing in it", objects.length === 0 && returned.length === 0);
    this.#saw("undo with only kept parts", objects.length > 0 && !isAnyBack);
    this.#saw("undo with 2 objects or more", objects.length >= 2);
    this.#saw("undo with 10,000 objects", objects.length >= 10_000);
    const { bytes, items } = sizeOfUndo({ ...undo, writers: writers.length });
    this.#saw("undo with 20,400 items", items === undoLimit.items);
    this.#saw("undo with 4 MiB", bytes >= undoLimit.bytes - 400);

    for (const { writer: number, value } of back) {
      const writer = writers[number - 1];
      this.#saw("undo: a field that goes away", !value);
      this.#saw("undo: an earlier value that is nothing", value?.kind.case === "nothing");

      if (writer) {
        const { agent } = writer;
        this.#saw("undo: a value by somebody who works by hand", !agent && number !== 1);
        this.#saw("undo: a value by the one who asks", number === 1);
        this.#saw("undo: a value by another run", agent !== undefined);
        const isUndone = runs.get(agent?.run ?? 0)?.state.tag === "undone";
        this.#saw("undo: a value by a run that is undone", isUndone);
        this.#saw("undo: a value by a run whose undo kept it", this.#keepers.has(agent?.run ?? 0));
      }
    }

    const own = runs.get(run);
    const keeps = objects.filter(isHeldLine);
    this.#saw("undo: a held object beside a free one", keeps.length > 0 && back.length > 0);

    if (keeps.length > 0) {
      this.#keepers.add(run);
    }

    for (const line of objects) {
      const { objectId, back: went, keptFields } = line;
      const { isInside, isCovered } = coverOf(document, held);
      const isKeptHere = isHeldLine(line) && isCovered(objectId);
      this.#saw("undo: a field that somebody holds", keptFields.some(isKept));
      const isMixed = keptFields.some(isKept) && !keptFields.every(isKept);
      this.#saw("undo: a held object with a field that somebody else changed", isMixed);
      const isIn = isInside(objectId);
      this.#saw("undo: kept because of something inside", isKeptHere && !isIn);
      const isAround = isKeptHere && isIn && !held.has(objectId);
      this.#saw("undo: kept because of something around", isAround);
      const isNew = isKeptHere && !coverOf(this.#groupStart, held).isCovered(objectId);
      this.#saw("undo: kept after a move into a held object in the same group", isNew);
      const isGone = held.has(objectId) && !document.objects.has(objectId);
      this.#saw("undo: a held object that was deleted", isGone);
      this.#saw("undo: an object with both parts", went.length > 0 && keptFields.length > 0);
      this.#saw("undo: an object that was deleted", line.objectStays === KeptReason.deleted);
      this.#sawLine(line, { document, isCovered: isCovered(objectId), wrote: own?.wrote ?? null });

      for (const { field, reason, writer: number } of keptFields) {
        const writer = writers[number - 1];
        this.#saw("undo: a field that somebody else changed", writer && !writer.agent);
        const isOther = reason === KeptReason.changed && writer?.agent !== undefined;
        this.#saw("undo: a field that another run changed", isOther);
        this.#saw("undo: a field, no room", reason === KeptReason.objectFull);
        this.#saw("undo: a writer without room", reason === KeptReason.changed && number === 0);

        const isSame =
          reason === KeptReason.changed &&
          writer?.agent !== undefined &&
          writer.id === own?.author.id;

        this.#saw("undo: a field that the same agent changed in another run", isSame);
        const now = document.objects.get(objectId)?.fields.get(field);
        const last = this.#lastOfRuns.get(JSON.stringify([run, objectId, field]));
        const isAgain = reason === KeptReason.changed && now && same(now.value, last);
        this.#saw("undo: the same value again by somebody else", isAgain);
      }

      for (const { name } of went) {
        const key = JSON.stringify([run, objectId, name]);
        this.#saw("undo: a field that the run wrote more than once", this.#twice.has(key));
      }
    }

    this.#sawReturned(undo, own?.wrote ?? null);
  }

  #sawLine(line: Line, { document, isCovered, wrote }: Around): void {
    const { objectId, place, point, placeStays, pointStays, objectStays, removed } = line;
    const { blocked, changed, held, inUse } = KeptReason;
    const object = document.objects.get(objectId);
    const isThere = object !== undefined;
    const record = wrote?.get(objectId);
    const isMove = place !== undefined && place.parentId !== object?.place.parentId;
    this.#saw("undo: an object goes", removed);

    const children = [...document.objects.values()].filter(
      (one) => one.place.parentId === objectId,
    );

    this.#saw("undo: an object goes after what lay in it", removed && children.length > 0);
    this.#saw("undo: a move goes back", isMove);
    this.#saw("undo: a place goes back in its parent", place !== undefined && !isMove);
    this.#saw("undo: a point goes back in its parent", point !== undefined && !isMove);
    const isHalfway = (place && placeStays === blocked) || (point && pointStays === blocked);
    this.#saw("undo: a move goes back only to an earlier one of the run", isHalfway);
    this.#saw("undo: a place, changed", placeStays === changed);
    this.#saw("undo: a point, changed", pointStays === changed);
    const isOnlyPlace = !place && placeStays === blocked && pointStays !== blocked;
    const isOnlyPoint = !point && pointStays === blocked && placeStays !== blocked;
    this.#saw("undo: a place, blocked by the other half", isOnlyPlace);
    this.#saw("undo: a point, blocked by the other half", isOnlyPoint);
    const isBoth = !place && !point && placeStays === blocked && pointStays === blocked;
    this.#saw("undo: a move, blocked", isBoth && isThere);
    this.#saw("undo: a move, blocked and back at the parent of the delete", isBoth && !isThere);
    const isHeldMove = placeStays === held && record?.home !== null;
    this.#saw("undo: a move, held", isHeldMove && isCovered);
    this.#saw("undo: a move, its home is in a held object", isHeldMove && !isCovered);
    this.#saw("undo: a made object, held", objectStays === held);
    this.#saw("undo: a made object, in use", objectStays === inUse);

    const isOwn =
      object !== undefined &&
      [object.placeWriter, object.pointWriter, ...[...object.fields.values()].map(writerOf)].every(
        (writer) => writer.agent?.run === object.placeWriter.agent?.run,
      );

    this.#saw("undo: a made object, only something lies in it", objectStays === inUse && isOwn);
  }

  #sawReturned({ objects, returned }: Undo, wrote: Around["wrote"]): void {
    const ids = new Set(returned.map(({ object }) => object.id));
    const said = new Set([...ids, ...objects.map(({ objectId }) => objectId)]);

    for (const [id, { made, deleted }] of wrote ?? []) {
      const isSpare = made && deleted !== null;
      this.#saw("undo: an object that the run made and deleted comes back", isSpare && ids.has(id));
      this.#saw(
        "undo: an object that the run made and deleted stays away",
        isSpare && !said.has(id),
      );
    }

    for (const { object, elsewhere, clamped } of returned) {
      const { parentId, order } = object.place;
      this.#saw("undo: an object comes back");
      this.#saw("undo: an object comes back into one that comes back", ids.has(parentId));
      this.#saw("undo: an object comes back elsewhere", elsewhere);
      this.#saw("undo: an object comes back at the top, elsewhere", elsewhere && parentId === "");
      this.#saw("undo: an object comes back and is clamped", clamped);
      const isLast = elsewhere && order.length === 4 && order.every((byte) => byte === 255);
      this.#saw("undo: an object comes back beside one with the highest key", isLast);
    }
  }

  #sawEntry(entry: NewEntry): void {
    const stored = storedIn(entry);

    if (entry.kind.case !== "edit") {
      return;
    }

    this.#sawWriters(entry.writers, stored);
    this.#saw("entry at the limit", entrySize(entry) === maxSize.entry);
    this.#saw("entry with 1,000 changes or more", stored.length >= 1000);
    this.#saw("entry with 4,076 changes", stored.length === 4076);
    const run = entry.writers[0]?.agent?.run;
    const written = new Set<string>();
    const created = new Set<string>();

    for (const { kind } of stored) {
      if (kind.case === "created") {
        const { objectId, type, fields } = kind.value;
        created.add(objectId);
        this.#saw("create");
        this.#saw("create with no fields", fields.length === 0);
        this.#saw("object with 1,014 fields", fields.length === 1014);
        const isFull = objectSize({ id: objectId, type, fields }) === maxSize.canvasObject;
        this.#saw("object at the limit", isFull);

        for (const { value } of fields) {
          this.#sawValue(value);
        }
      }

      if (kind.case === "fieldSet") {
        const { objectId, field, replaced, replacedWriter } = kind.value;
        const isNothing = replaced.kind.case === "nothing";
        const key = JSON.stringify([objectId, field.name]);
        this.#saw("set");
        this.#saw("set a field that nobody wrote", replacedWriter === 0);
        this.#saw("set a field that was set to nothing", replacedWriter > 0 && isNothing);
        this.#saw("set to nothing", field.value.kind.case === "nothing");
        this.#saw("set to the same value", same(field.value, replaced));
        this.#saw("set one field twice in an edit", written.has(key));
        this.#sawValue(field.value);
        written.add(key);

        if (run !== undefined) {
          const ofRun = JSON.stringify([run, objectId, field.name]);

          if (this.#lastOfRuns.has(ofRun)) {
            this.#twice.add(ofRun);
          }

          this.#lastOfRuns.set(ofRun, plainValue(field.value));
        }
      }

      if (kind.case === "deleted") {
        const { object } = kind.value;
        this.#saw("delete");
        this.#saw("create and delete in one edit", created.has(object.id));
        const isFull = objectSize(object) === maxSize.canvasObject;
        this.#saw("delete of an object at the limit", isFull);
      }
    }
  }

  #sawWriters(writers: ReadonlyArray<Author>, stored: ReadonlyArray<StoredChange>): void {
    const [author, ...others] = writers;
    const ids = others.map(({ id }) => id);
    this.#saw("entry with 4,061 writers", writers.length === 4061);
    this.#saw("entry by an agent", author?.agent !== undefined);
    this.#saw("entry with 3 writers or more", writers.length > 2);
    this.#saw("entry that replaces another run of its author", ids.includes(author?.id ?? ""));

    const isOwn = stored.some(
      ({ kind }) => kind.case === "fieldSet" && kind.value.replacedWriter === 1,
    );

    this.#saw("entry that replaces what its author wrote", isOwn);
  }

  #sawValue({ kind }: Value): void {
    if (kind.case === "nothing" || kind.case === "unknown") {
      return;
    }

    this.#saw(`value ${kind.case}`);
    this.#saw("empty text", kind.case === "text" && kind.value === "");
    this.#saw("empty data", kind.case === "data" && kind.value.length === 0);
    this.#saw("text at the limit", kind.case === "text" && textSize(kind.value) === valueLimit);
    this.#saw("data at the limit", kind.case === "data" && kind.value.length === valueLimit);
  }
}

const levelOf = ({ objects }: Document, id: string): number => {
  let level = 0;

  for (let object = objects.get(id); object; object = objects.get(object.place.parentId)) {
    level += 1;
  }

  return level;
};

const isFullEntry = (bytes: Uint8Array): boolean => {
  if (bytes.length < 100_000) {
    return false;
  }

  const entry = decodeEntry(bytes);

  return entry.ok && entrySize(entry.value) === maxSize.entry;
};

const storedIn = ({ kind }: NewEntry): ReadonlyArray<StoredChange> =>
  kind.case === "edit" ? kind.value.changes : [];

const isActing = ({ runs }: Copy, author: Author): boolean => {
  const run = runs.get(author.agent?.run ?? 0);

  return run?.state.tag === "open" && sameAuthor(run.author, author);
};

const whats = ["changes", "start", "end", "undo"] as const;

const what = (name: string): (typeof whats)[number] =>
  whats.find((one) => one === name) ?? "changes";

const takenBefore = (start: Copy, proposals: ReadonlyArray<Proposal>): number => {
  const work = new Work(start.document);
  let copy = start;

  for (const [at, proposal] of proposals.entries()) {
    if (at > 0 && work.with(proposal.edit, copy.runs) > mostWork) {
      return at;
    }

    const { runs } = copy;
    const { entry, copy: next } = decideEdit(copy, proposal);
    work.take(proposal.edit, runs, entry);
    copy = next;
  }

  return proposals.length;
};

const objectIdsOf = (proposals: ReadonlyArray<OpenEdit>): ReadonlyArray<string> =>
  proposals.flatMap(({ edit }) =>
    edit.changes.flatMap(({ kind }) => (kind.case === "unknown" ? [] : [kind.value.objectId])),
  );

const sortsDifferently = (objects: ReadonlyArray<{ readonly id: string }>): boolean => {
  const ids = objects.map(({ id }) => id);

  return !same(ids.toSorted(), ids.toSorted(byBytes));
};
