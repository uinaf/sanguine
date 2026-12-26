import { answerAfter, answered, idsIn, idsOf, listIds, newWatched } from "./changes.ts";
import type { Answered, Watched } from "./changes.ts";
import {
  applyChanges,
  coverOf,
  emptyDocument,
  entrySize,
  isUnseen,
  plainEdit,
  refused,
  requestOf,
  viewObjects,
} from "./document.ts";
import type { Cover, Document, RefusedChange } from "./document.ts";
import {
  decodeCoreInput,
  decodeEntry,
  DropReason,
  encodeCoreOutput,
  encodeEntry,
  Fault,
  format,
  lastNumber,
  maxSize,
  RefusalReason,
  RunEnd,
  StateCopy,
} from "./messages.ts";
import type {
  Answer,
  Author,
  Change,
  CoreInput,
  CoreOutputKind,
  Edit,
  EndAccess,
  Entry,
  OpenEdit,
  Proposal,
  Read,
  ReadChanges,
  SettledNumber,
} from "./messages.ts";
import type { Core, ToStore } from "./core.ts";
import {
  authorOf,
  closeRuns,
  isAboveLimit,
  isOpen,
  mayAct,
  noRecords,
  noteChanges,
  sizeOfRun,
  startRun,
} from "./runs.ts";
import type { Records, Runs } from "./runs.ts";
import { applyUndo, undoRun } from "./undo.ts";
import { cutPages, partsOf, viewOfPart } from "./pages.ts";
import type { NamedView, Part } from "./pages.ts";
import { compareWith, itemsIn, openWith, partsOfCopy, readPart } from "./snapshot.ts";
import type { Comparing, GivenPart, Opening } from "./snapshot.ts";
import { oldUpTo, withoutClients } from "./forgetting.ts";
import { hasUnknownKind, hasUnknownOutsideEdits, hasUnknownPart } from "./unknown.ts";
import { allows, isOver, lastStopOf, noAccess, openRunsOf, withStop } from "./passes.ts";
import type { Access } from "./passes.ts";
import { byBytes, same } from "./values.ts";
import { mostWork, Work } from "./work.ts";
import { plainAuthor } from "./writers.ts";

type Settled = Pick<SettledNumber, "digest" | "outcome"> & { readonly turn: number };

/** All clients together keep this many refusals and answers `undone`. */
export const mostRefusals = 10_000;

export interface Client {
  readonly floor: number;
  readonly settled: ReadonlyMap<number, Settled>;
  /** The time in the entry of its newest saved edit, or 0. */
  readonly lastSavedAt: number;
}

export interface Copy extends Records, Access {
  readonly head: number;
  readonly document: Document;
  readonly clients: ReadonlyMap<string, Client>;
  /** Counts what was ever settled, so that the oldest refusal is known. */
  readonly turns: number;
}

interface Group {
  readonly proposals: ReadonlyArray<Proposal>;
  readonly answers: ReadonlyArray<Answer>;
  readonly entries: ReadonlyArray<Uint8Array>;
}

interface Copies {
  readonly decided: Copy;
  readonly confirmed: Copy;
  readonly shown: Copy;
  readonly open: Group | null;
}

type Reading =
  | { readonly of: "copy"; readonly copy: StateCopy; readonly page: number }
  | ({
      readonly of: "changes";
      readonly after: number;
      readonly page: number;
      readonly pages: ReadonlyArray<ReadonlyArray<Part>>;
    } & Omit<Answered, "parts">)
  | { readonly of: "accessEnds"; readonly page: number }
  | ({ readonly of: "parts" } & Comparing);

export interface State extends Copies {
  readonly watched: Watched;
  readonly nextPage: Reading | null;
  /** The snapshot that is being read, with the parts that are left. */
  readonly giving: Giving | null;
  /** Not null while the core opens from a snapshot. */
  readonly opening: Opening | "nothing yet" | null;
}

interface Giving {
  readonly parts: ReadonlyArray<GivenPart>;
  readonly next: number;
}

export interface Step {
  readonly state: State;
  readonly output: CoreOutputKind;
}

const settledOn = (copy: Copy): Copies => {
  const kept = withoutOldRefusals(copy);

  return { decided: kept, confirmed: kept, shown: kept, open: null };
};

const newCopy: Copy = {
  head: 0,
  document: emptyDocument,
  clients: new Map(),
  ...noRecords,
  ...noAccess,
  turns: 0,
};

export const newState: State = {
  ...{ decided: newCopy, confirmed: newCopy, shown: newCopy, open: null },
  watched: newWatched,
  nextPage: null,
  giving: null,
  opening: null,
};

const done: CoreOutputKind = { case: "done", value: {} };

const release = (answers: ReadonlyArray<Answer>): CoreOutputKind =>
  answers.length === 0 ? done : { case: "released", value: { answers } };

const faultIn = (state: State, value: Fault): Step => ({
  state: { ...state, nextPage: null },
  output: { case: "fault", value },
});

export const step = (state: State, input: CoreInput | null): Step => {
  if (!input || hasUnknownOutsideEdits(input)) {
    return faultIn(state, Fault.unreadable);
  }

  if (input.kind.case === "loadPart") {
    return loadPart(state, input.kind.value.part);
  }

  if (state.opening) {
    return faultIn(state, Fault.opening);
  }

  if (input.kind.case === "snapshot") {
    return givePart(state, input.kind.value.part);
  }

  if (input.kind.case === "stopSnapshot") {
    return { state: { ...state, giving: null, nextPage: null }, output: done };
  }

  if (input.kind.case === "comparePart") {
    return comparePart(state, input.kind.value.part);
  }

  if (input.kind.case === "read") {
    return readPage(state, input.kind.value);
  }

  if (input.kind.case === "changes") {
    return changesPage(state, input.kind.value);
  }

  if (input.kind.case === "accessEnds") {
    return accessEndsPage(state, input.kind.value.page);
  }

  const next = change(state, input);

  if (next.tag === "fault") {
    return faultIn(state, next.fault);
  }

  const { copies, output, ids = [], previewed } = next;
  const watched = listIds(state.watched, ids, previewed);

  return { state: { ...state, ...copies, watched, nextPage: null }, output };
};

type Next =
  | { readonly tag: "fault"; readonly fault: Fault }
  | {
      readonly tag: "changed";
      readonly copies: Copies;
      readonly output: CoreOutputKind;
      readonly ids?: ReadonlyArray<string>;
      readonly previewed?: ReadonlySet<string>;
    };

const fault = (value: Fault): Next => ({ tag: "fault", fault: value });

const change = (state: Copies, { kind: input }: CoreInput): Next => {
  const { open, confirmed, decided } = state;

  switch (input.case) {
    case "load": {
      if (open) {
        return fault(Fault.batchOpen);
      }

      if (input.value.after !== confirmed.head) {
        return fault(Fault.wrongPosition);
      }

      const { copy, left } = applyFitting(confirmed, input.value.entries);

      if (left.length > 0) {
        return fault(Fault.badEntry);
      }

      const ids = idsIn(input.value.entries);

      return { tag: "changed", copies: settledOn(copy), output: done, ids };
    }

    case "decide": {
      if (open) {
        return fault(Fault.batchOpen);
      }

      const { proposals, heldIds } = input.value;

      if (proposals.some((proposal) => isOver(confirmed, proposal))) {
        return fault(Fault.accessEnded);
      }

      const { copy, answers, saved, names } = decideAll(decided, proposals, {
        held: new Set(heldIds),
        savedAt: input.value.savedAt,
        endsEarly: true,
      });

      const entries = saved.map((one) => encoded(one, input.value.savedAt));

      if (entries.length === 0) {
        return { tag: "changed", copies: settledOn(copy), output: release(answers) };
      }

      return {
        tag: "changed",
        copies: {
          decided: copy,
          confirmed,
          shown: confirmed,
          open: { proposals: proposals.slice(0, answers.length), answers, entries },
        },
        output: {
          case: "toStore",
          value: { expectedHead: confirmed.head, entries, decided: names },
        },
      };
    }

    case "endAccess": {
      if (open) {
        return fault(Fault.batchOpen);
      }

      if (confirmed.head === lastNumber) {
        return fault(Fault.wrongPosition);
      }

      const { savedAt, personId, endsRuns, requestId, by } = input.value;
      const value = { personId, endsRuns, requestId, by };
      const entries = [encoded({ writers: [], kind: { case: "accessEnded", value } }, savedAt)];

      return {
        tag: "changed",
        copies: {
          decided: withoutAccess(decided, value),
          confirmed,
          shown: confirmed,
          open: { proposals: [], answers: [], entries },
        },
        output: {
          case: "toStore",
          value: { expectedHead: confirmed.head, entries, decided: [] },
        },
      };
    }

    case "forgetClients": {
      if (open) {
        return fault(Fault.batchOpen);
      }

      const { savedAt } = input.value;
      const upTo = oldUpTo(confirmed.clients, savedAt);
      const clients = upTo === 0 ? null : withoutClients(confirmed.clients, upTo, savedAt);

      if (!clients) {
        return { tag: "changed", copies: settledOn(confirmed), output: done };
      }

      if (confirmed.head === lastNumber) {
        return fault(Fault.wrongPosition);
      }

      const kind = { case: "clientsForgotten", value: { upTo } } as const;
      const entries = [encoded({ writers: [], kind }, savedAt)];

      return {
        tag: "changed",
        copies: {
          decided: { ...decided, clients, head: decided.head + 1 },
          confirmed,
          shown: confirmed,
          open: { proposals: [], answers: [], entries },
        },
        output: {
          case: "toStore",
          value: { expectedHead: confirmed.head, entries, decided: [] },
        },
      };
    }

    case "stored": {
      if (!open) {
        return fault(Fault.noBatch);
      }

      if (input.value.head !== decided.head) {
        return fault(Fault.wrongHead);
      }

      const toSend = { after: confirmed.head, entries: open.entries };

      return {
        tag: "changed",
        copies: settledOn(decided),
        output: { case: "released", value: { answers: open.answers, toSend } },
        ids: idsIn(open.entries),
      };
    }

    case "dropped": {
      const refusal = dropRefusal(input.value.reason);

      if (refusal === "unreadable") {
        return fault(Fault.unreadable);
      }

      if (!open) {
        return fault(Fault.noBatch);
      }

      if (input.value.head !== decided.head) {
        return fault(Fault.wrongHead);
      }

      if (refusal === null) {
        return { tag: "changed", copies: settledOn(confirmed), output: done };
      }

      const { copy, answers } = decideAll(confirmed, open.proposals, { refuseNew: refusal });

      return { tag: "changed", copies: settledOn(copy), output: release(answers) };
    }

    case "preview": {
      if (open) {
        return fault(Fault.batchOpen);
      }

      const { proposals } = input.value;
      const { copy: shown, saved } = decideAll(confirmed, proposals, { isGuess: true });
      const answers = proposals.flatMap((proposal) => knownAnswer(confirmed, proposal));

      return {
        tag: "changed",
        copies: { ...state, shown },
        output: answers.length === 0 ? done : { case: "known", value: { answers } },
        previewed: new Set(saved.flatMap(idsOf)),
      };
    }

    case "read":
    case "changes":
    case "accessEnds":
    case "snapshot":
    case "stopSnapshot":
    case "loadPart":
    case "comparePart":
    case "unknown":
      return fault(Fault.unreadable);
  }
};

const withoutAccess = (
  copy: Copy,
  { personId, endsRuns }: Pick<EndAccess, "personId" | "endsRuns">,
): Copy => {
  const head = copy.head + 1;
  const ended = endsRuns ? openRunsOf(copy.runs, personId) : [];

  return {
    ...copy,
    ...closeRuns(copy, ended, "ended", head),
    accessEnds: new Map(copy.accessEnds).set(personId, head),
    head,
  };
};

const dropRefusal = (reason: DropReason): RefusalReason | "unreadable" | null => {
  if (reason === DropReason.forget) {
    return null;
  }

  return reason === DropReason.tooLarge ? RefusalReason.tooLarge : "unreadable";
};

interface How {
  readonly refuseNew?: RefusalReason;
  readonly isGuess?: boolean;
  readonly savedAt?: number;
  readonly held?: ReadonlySet<string>;
  readonly endsEarly?: boolean;
}

const decideAll = (before: Copy, proposals: ReadonlyArray<OpenEdit>, how: How = {}) => {
  let copy = before;
  const answers: Array<Answer> = [];
  const saved: Array<NewEntry> = [];
  const names: Array<ToStore["decided"][number]> = [];
  const work = new Work(before.document);

  for (const proposal of proposals) {
    const { runs } = copy;

    if (how.endsEarly && answers.length > 0 && work.with(proposal.edit, runs) > mostWork) {
      break;
    }

    const decided = decideEdit(copy, proposal, how);
    work.take(proposal.edit, runs, decided.entry);
    copy = decided.copy;
    answers.push(decided.answer);

    const { clientId, number: editNumber } = proposal.edit;
    names.push({ clientId, editNumber, position: decided.entry ? copy.head : 0 });

    if (decided.entry) {
      saved.push(decided.entry);
    }
  }

  return { copy, answers, saved, names };
};

const encoded = ({ writers, kind }: NewEntry, savedAt: number): Uint8Array =>
  bytesOf(encodeEntry({ format, writers, savedAt, kind }));

const knownAnswer = (confirmed: Copy, proposal: OpenEdit): ReadonlyArray<Answer> => {
  const { clientId, number } = proposal.edit;
  const { floor, settled } = clientOf(confirmed, clientId);

  return number < floor || settled.has(number) ? [decideEdit(confirmed, proposal).answer] : [];
};

const nobodyHolds: ReadonlySet<string> = new Set();

/** An entry without its time, because no answer depends on that. */
export type NewEntry = Pick<Entry, "writers" | "kind">;

export interface Decided {
  readonly copy: Copy;
  readonly answer: Answer;
  readonly entry?: NewEntry;
}

export const decideEdit = (
  before: Copy,
  proposal: OpenEdit | Proposal,
  { refuseNew, isGuess = false, held = nobodyHolds, savedAt = 0 }: How = {},
): Decided => {
  const { sender, oldestOpenEdit, edit } = proposal;
  const { clientId, number, digest, changes, request } = edit;

  const answer = (outcome: Answer["outcome"]): Answer => ({
    clientId,
    editNumber: number,
    outcome,
  });

  const known = clientOf(before, clientId);

  if (number < known.floor) {
    return { copy: before, answer: answer({ case: "forgotten", value: { upTo: 0 } }) };
  }

  const first = known.settled.get(number);

  if (first && !same(first.digest, digest)) {
    const reason = RefusalReason.numberReused;

    return { copy: before, answer: answer({ case: "refused", value: { reason } }) };
  }

  if (first) {
    return { copy: before, answer: answer(first.outcome) };
  }

  const floor = Math.max(known.floor, Math.min(oldestOpenEdit, number));

  const settledAs = (outcome: Settled["outcome"], next = before): Decided => ({
    copy: settle(next, clientId, number, { digest, outcome }, savedAt),
    answer: answer(outcome),
  });

  const refuse = (reason: RefusalReason): Decided =>
    settledAs({ case: "refused", value: { reason } });

  if (refuseNew !== undefined) {
    return refuse(refuseNew);
  }

  const isUnknown = hasUnknownPart(edit);

  if (changes.length === 0 && !request && !isUnknown) {
    return refuse(RefusalReason.noChanges);
  }

  if (isUnknown || isImpossible(sender, edit)) {
    return refuse(RefusalReason.unknownKind);
  }

  const position = before.head + 1;
  const author = authorOf(sender, edit, position);
  const isStart = request?.kind.case === "startRun";

  if (!isGuess && "can" in proposal) {
    if (!allows(proposal.can, sender, edit, before.runs)) {
      return refuse(RefusalReason.notAllowed);
    }

    if (isStart && proposal.passPosition < lastStopOf(before, sender)) {
      return refuse(RefusalReason.startNeedsNewPass);
    }
  }

  const target = request?.kind.case === "undoRun" ? before.runs.get(request.kind.value.run) : null;

  if (target?.state.tag === "undone") {
    return settledAs({ case: "undone", value: { position: target.state.position } });
  }

  if (!isStart && !(sender.agent ? mayAct(before.runs, author) : edit.run === 0)) {
    return refuse(RefusalReason.runEnded);
  }

  if (before.head === lastNumber) {
    return refuse(RefusalReason.canvasFull);
  }

  const cover = coverOf(before.document, held);

  if (sender.agent && changes.some((change) => isHeld(before.document, change, cover))) {
    return refuse(RefusalReason.held);
  }

  const hasMissed = changes.some((change) =>
    isUnseen(before.document, change, {
      by: author,
      seen: change.seenUpTo,
      head: before.head,
    }),
  );

  if (sender.agent && hasMissed) {
    return refuse(RefusalReason.changed);
  }

  const result = apply(before, edit, { author, position, oldestOpenEdit: floor, cover });

  if (result.tag === "refused") {
    return refuse(result.reason);
  }

  if (entrySize(result.entry) > maxSize.entry) {
    return refuse(RefusalReason.editTooLarge);
  }

  if (!request && isFull(result.next.runs ?? before.runs, author)) {
    return refuse(RefusalReason.runFull);
  }

  const outcome = { case: "saved", value: { position } } as const;

  if (request && isGuess) {
    return settledAs(outcome);
  }

  const saved = settledAs(outcome, { ...before, ...result.next, head: position });

  return { ...saved, copy: withFloor(saved.copy, clientId, floor), entry: result.entry };
};

const isFull = (runs: Runs, { agent }: Author): boolean => {
  const run = agent && runs.get(agent.run);

  return run !== undefined && isAboveLimit(sizeOfRun(run));
};

const isHeld = (
  { objects }: Document,
  { kind }: Change,
  { isInside, isCovered }: Cover,
): boolean => {
  if (kind.case === "unknown") {
    return false;
  }

  const { objectId } = kind.value;
  const isPut = kind.case === "create" || kind.case === "move";

  return (
    (kind.case !== "create" && objects.has(objectId) && isCovered(objectId)) ||
    (isPut && isInside(kind.value.place.parentId))
  );
};

const isImpossible = ({ agent }: Proposal["sender"], { changes, run, request }: Edit): boolean => {
  if (!request) {
    return false;
  }

  const isStart = request.kind.case === "startRun";

  return changes.length > 0 || (isStart && (agent === undefined || run !== 0));
};

type Applied =
  | RefusedChange
  | {
      readonly tag: "applied";
      readonly entry: NewEntry;
      readonly next: Partial<Copy>;
    };

interface Saving {
  readonly author: Author;
  readonly position: number;
  readonly oldestOpenEdit: number;
  readonly cover: Cover;
}

const apply = (
  copy: Copy,
  { clientId, number, digest, changes, request }: Edit,
  { author, position, oldestOpenEdit, cover }: Saving,
): Applied => {
  const { document, runs, forgottenRun } = copy;
  const about = { clientId, number, digest, oldestOpenEdit };

  switch (request?.kind.case) {
    case undefined: {
      const result = applyChanges(document, changes, author, position);

      if (result.tag === "refused") {
        return result;
      }

      const { writers, stored } = result;

      return {
        tag: "applied",
        entry: { writers, kind: { case: "edit", value: { ...about, changes: stored } } },
        next: { document: result.document, runs: noteChanges(runs, writers, stored, position) },
      };
    }

    case "startRun": {
      const { name, plannedObjects } = request.kind.value;

      return {
        tag: "applied",
        entry: {
          writers: [author],
          kind: { case: "runStarted", value: { ...about, name, plannedObjects } },
        },
        next: { runs: startRun(runs, position, author) },
      };
    }

    case "endRun": {
      const { run, reason } = request.kind.value;

      return isOpen(runs, run)
        ? {
            tag: "applied",
            entry: {
              writers: [author],
              kind: { case: "runEnded", value: { ...about, run, reason } },
            },
            next: endOf(copy, run, reason, position),
          }
        : refused(RefusalReason.runEnded);
    }

    case "undoRun": {
      const { run } = request.kind.value;
      const records = { runs, forgottenRun };
      const result = undoRun(document, records, run, { by: author, position, cover });

      if (result.tag === "refused") {
        return result;
      }

      const { writers, objects, returned } = result;

      return {
        tag: "applied",
        entry: { writers, kind: { case: "undo", value: { ...about, run, objects, returned } } },
        next: { document: result.document, ...undoneIn(copy, run, position) },
      };
    }

    case "unknown":
      return refused(RefusalReason.unknownKind);
  }
};

const endOf = (copy: Copy, run: number, reason: RunEnd, position: number): Partial<Copy> => {
  const author = copy.runs.get(run)?.author;

  return {
    ...closeRuns(copy, [run], "ended", position),
    ...(reason === RunEnd.stopped &&
      author && { lastStops: withStop(copy.lastStops, author, position) }),
  };
};

const undoneIn = (copy: Copy, run: number, position: number): Partial<Copy> => {
  const author = copy.runs.get(run)?.author;

  return {
    ...closeRuns(copy, [run], "undone", position),
    ...(isOpen(copy.runs, run) &&
      author && { lastStops: withStop(copy.lastStops, author, position) }),
  };
};

/** Applies entries as long as they fit. What is left starts with the first bad one. */
export const applyFitting = (before: Copy, entries: ReadonlyArray<Uint8Array>) => {
  let copy = before;

  for (const [at, bytes] of entries.entries()) {
    const entry = decodeEntry(bytes);
    const next = entry.ok ? applyEntry(copy, entry.value) : null;

    if (!next) {
      return { copy, left: entries.slice(at) };
    }

    copy = next;
  }

  return { copy, left: [] };
};

const applyEntry = (copy: Copy, received: Entry): Copy | null => {
  const { kind, writers } = received;
  const [author] = writers;

  if (received.format !== format || hasUnknownKind(received)) {
    return null;
  }

  if (kind.case === "accessEnded") {
    return writers.length === 0 && copy.head < lastNumber ? withoutAccess(copy, kind.value) : null;
  }

<<<<<<< HEAD
  if (kind.case === "clientsForgotten") {
    const clients = withoutClients(copy.clients, kind.value.upTo, received.savedAt);
    const isRight = writers.length === 0 && copy.head < lastNumber;

    return isRight && clients ? { ...copy, clients, head: copy.head + 1 } : null;
  }

  if (!author || kind.case === "unknown" || entrySize(received) > maxSize.entry) {
=======
  if (
    !author ||
    kind.case === "unknown" ||
    kind.case === "clientsForgotten" ||
    entrySize(received) > maxSize.entry
  ) {
>>>>>>> lane/35-forget-messages
    return null;
  }

  const { clientId, number, digest, oldestOpenEdit } = kind.value;
  const client = clientOf(copy, clientId);
  const isFloorRight = client.floor <= oldestOpenEdit && oldestOpenEdit <= number;

  if (!isFloorRight || client.settled.has(number)) {
    return null;
  }

  const position = copy.head + 1;

  if (kind.case !== "runStarted" && !mayAct(copy.runs, author)) {
    return null;
  }

  const next = applyKind(copy, kind, writers, author);
  const outcome = { case: "saved", value: { position } } as const;

  if (!next) {
    return null;
  }

  const after = settle(
    { ...copy, ...next, head: position },
    clientId,
    number,
    { digest, outcome },
    received.savedAt,
  );

  return withFloor(after, clientId, oldestOpenEdit);
};

const applyKind = (
  copy: Copy,
  kind: Exclude<Entry["kind"], { readonly case: "unknown" | "accessEnded" | "clientsForgotten" }>,
  writers: ReadonlyArray<Author>,
  author: Author,
): Partial<Copy> | null => {
  const { head, document, runs } = copy;
  const position = head + 1;

  switch (kind.case) {
    case "edit": {
      const { changes } = plainEdit(kind.value);

      if (changes.length === 0) {
        return null;
      }

      const result = applyChanges(document, changes.map(requestOf), author, position, "anything");

      const isSame =
        result.tag === "changed" &&
        same(result.stored, changes) &&
        same(result.writers, writers.map(plainAuthor));

      if (!isSame) {
        return null;
      }

      const noted = noteChanges(runs, result.writers, changes, position);

      return isFull(noted, author) ? null : { document: result.document, runs: noted };
    }

    case "runStarted":
      return writers.length === 1 && author.agent?.run === position
        ? { runs: startRun(runs, position, author) }
        : null;
    case "runEnded": {
      const { run, reason } = kind.value;

      return writers.length === 1 && isOpen(runs, run) ? endOf(copy, run, reason, position) : null;
    }

    case "undo": {
      const run = runs.get(kind.value.run);

      if (!run?.wrote || run.state.tag === "undone") {
        return null;
      }

      const after = applyUndo(document, kind.value, writers, {
        run: run.author,
        wrote: run.wrote,
        position,
      });

      return (
        after && {
          document: after,
          ...undoneIn(copy, kind.value.run, position),
        }
      );
    }
  }
};

export const clientOf = (copy: Copy, clientId: string): Client =>
  copy.clients.get(clientId) ?? { floor: 1, settled: new Map(), lastSavedAt: 0 };

const withFloor = (copy: Copy, clientId: string, floor: number): Copy => {
  const client = clientOf(copy, clientId);
  const { floor: before, settled } = client;

  if (floor === before) {
    return copy;
  }

  const kept = new Map([...settled].filter(([number]) => number >= floor));

  return withClient(copy, clientId, { ...client, floor, settled: kept });
};

const settle = (
  copy: Copy,
  clientId: string,
  number: number,
  settled: Omit<Settled, "turn">,
  savedAt: number,
): Copy => {
  const client = clientOf(copy, clientId);
  const { turns: turn } = copy;

  return withClient({ ...copy, turns: turn + 1 }, clientId, {
    ...client,
    settled: new Map(client.settled).set(number, { ...settled, turn }),
    lastSavedAt: settled.outcome.case === "saved" ? savedAt : client.lastSavedAt,
  });
};

const withoutOldRefusals = (copy: Copy): Copy => {
  const turns = [...copy.clients.values()]
    .flatMap(({ settled }) => [...settled.values()])
    .flatMap(({ outcome, turn }) => (outcome.case === "saved" ? [] : [turn]))
    .toSorted((a, b) => a - b);

  const oldestKept = turns.at(-mostRefusals);

  if (turns.length <= mostRefusals || oldestKept === undefined) {
    return copy;
  }

  const clients = [...copy.clients].map(([clientId, client]) => {
    const kept = [...client.settled].filter(
      ([, { outcome, turn }]) => outcome.case === "saved" || turn >= oldestKept,
    );

    return [clientId, { ...client, settled: new Map(kept) }] as const;
  });

  return { ...copy, clients: new Map(clients.filter(([, { settled }]) => settled.size > 0)) };
};

const withClient = (copy: Copy, clientId: string, client: Client): Copy => ({
  ...copy,
  clients: new Map(copy.clients).set(clientId, client),
});

const pageSize = 4096;

const pagesOf = (copy: Copy, isShown: boolean): ReadonlyArray<CoreOutputKind> => {
  const view = viewCopy(copy);
  const parts = partsOf(isShown ? { ...view, deletedIds: [], clients: [] } : view);

  return cutPages(parts, pageSize).map((page, at, pages) => {
    const { objects, deletedIds, clients, writers } = viewOfPart(page);
    const more = at + 1 < pages.length;

    return isShown
      ? { case: "shown", value: { objects, more, writers } }
      : { case: "view", value: { head: copy.head, objects, deletedIds, clients, more, writers } };
  });
};

const views = new WeakMap<Copy, ReadonlyArray<CoreOutputKind>>();
const shownViews = new WeakMap<Copy, ReadonlyArray<CoreOutputKind>>();

const keptPagesOf = (copy: Copy, isShown: boolean): ReadonlyArray<CoreOutputKind> => {
  const kept = isShown ? shownViews : views;
  const pages = kept.get(copy) ?? pagesOf(copy, isShown);
  kept.set(copy, pages);

  return pages;
};

const changesPage = (state: State, { after, page }: ReadChanges): Step => {
  const reading = page === 0 ? startChanges(state, after) : state.nextPage;

  if (reading?.of !== "changes" || reading.after !== after || reading.page !== page) {
    return faultIn(state, Fault.readInterrupted);
  }

  const { number, whole, pages } = reading;
  const more = page + 1 < pages.length;
  const { objects, deletedIds: removedIds, writers } = viewOfPart(pages[page] ?? []);

  return {
    state: more
      ? { ...state, nextPage: { ...reading, page: page + 1 } }
      : { ...state, watched: answered(state.watched, number), nextPage: null },
    output: { case: "changes", value: { number, whole, objects, removedIds, more, writers } },
  };
};

const startChanges = ({ watched, shown }: State, after: number): Reading => {
  const { parts, ...answer } = answerAfter(after, watched, shown.document);

  return { of: "changes", after, page: 0, pages: cutPages(parts, pageSize), ...answer };
};

const readPage = (state: State, { copy, page }: Read): Step => {
  const wanted = {
    [StateCopy.confirmed]: state.confirmed,
    [StateCopy.decided]: state.decided,
    [StateCopy.shown]: state.shown,
  }[copy];

  if (!wanted) {
    return faultIn(state, Fault.unreadable);
  }

  const { nextPage } = state;
  const isNext = nextPage?.of === "copy" && nextPage.copy === copy && nextPage.page === page;

  if (page !== 0 && !isNext) {
    return faultIn(state, Fault.readInterrupted);
  }

  const isShown = copy === StateCopy.shown;
  const pages = keptPagesOf(wanted, isShown);
  const output = pages[page];

  if (!output) {
    throw new Error(`a reading goes on after its last page, ${page}`);
  }

  const more = page + 1 < pages.length;

  return {
    state: { ...state, nextPage: more ? { of: "copy", copy, page: page + 1 } : null },
    output,
  };
};

const endsOnPage = 8;

const accessEndsPage = (state: State, page: number): Step => {
  const { nextPage } = state;

  if (page !== 0 && !(nextPage?.of === "accessEnds" && nextPage.page === page)) {
    return faultIn(state, Fault.readInterrupted);
  }

  const all = [...state.confirmed.accessEnds]
    .toSorted(([a], [b]) => byBytes(a, b))
    .map(([personId, position]) => ({ personId, position }));

  const more = (page + 1) * endsOnPage < all.length;
  const ends = all.slice(page * endsOnPage, (page + 1) * endsOnPage);

  return {
    state: { ...state, nextPage: more ? { of: "accessEnds", page: page + 1 } : null },
    output: { case: "accessEnds", value: { ends, more } },
  };
};

const givePart = (state: State, part: number): Step => {
  const giving = part === 0 ? { parts: partsOfCopy(state.confirmed), next: 0 } : state.giving;
  const given = giving?.next === part ? giving.parts[part] : undefined;

  if (!giving || !given) {
    return faultIn({ ...state, giving: null }, Fault.readInterrupted);
  }

  return {
    state: { ...state, giving: given.more ? { ...giving, next: part + 1 } : null, nextPage: null },
    output: { case: "part", value: given },
  };
};

const loadPart = (state: State, bytes: Uint8Array): Step => {
  if (state.open) {
    return faultIn(state, Fault.batchOpen);
  }

  if (state.confirmed.head !== 0) {
    return faultIn(state, Fault.wrongPosition);
  }

  const part = readPart(bytes);
  const before = state.opening === "nothing yet" ? null : state.opening;
  const next = part && openWith(before, part);

  if (!next) {
    return faultIn({ ...state, opening: "nothing yet" }, Fault.badPart);
  }

  return "head" in next
    ? { state: { ...newState, ...settledOn(next) }, output: done }
    : { state: { ...state, opening: next, nextPage: null }, output: done };
};

const comparePart = (state: State, bytes: Uint8Array): Step => {
  const { confirmed, nextPage } = state;
  const part = readPart(bytes);

  if (!part) {
    return faultIn(state, Fault.badPart);
  }

  const goesOn = nextPage?.of === "parts" && nextPage.next === part.number ? nextPage : null;

  const comparing =
    part.number === 0 ? { expected: itemsIn(confirmed), next: 0, passed: 0 } : goesOn;

  if (!comparing) {
    return faultIn(state, Fault.readInterrupted);
  }

  const next = compareWith(comparing, confirmed, part);

  return {
    state: { ...state, nextPage: next && part.more ? { of: "parts", ...next } : null },
    output: { case: "compared", value: { equal: next !== null, more: part.more } },
  };
};

const viewCopy = (copy: Copy): NamedView => ({
  objects: viewObjects(copy.document),
  deletedIds: [...copy.document.deleted].toSorted(byBytes),
  clients: [...copy.clients]
    .toSorted(([a], [b]) => byBytes(a, b))
    .map(([clientId, { floor, settled }]) => ({
      clientId,
      floor,
      settled: [...settled]
        .toSorted(([a], [b]) => a - b)
        .map(([number, { digest, outcome }]) => ({ number, digest, outcome })),
    })),
});

export interface Model extends Core {
  readonly state: () => State;
}

const encodedOutputs = new WeakMap<CoreOutputKind, Uint8Array>();

const encodeOnce = (output: CoreOutputKind): Uint8Array => {
  const bytes = encodedOutputs.get(output) ?? bytesOf(encodeCoreOutput({ kind: output }));
  encodedOutputs.set(output, bytes);

  return bytes;
};

export const openModel = (): Model => {
  let state = newState;

  return {
    step: (bytes) => {
      const input = decodeCoreInput(bytes);
      const result = step(state, input.ok ? input.value : null);
      state = result.state;

      return encodeOnce(result.output);
    },
    state: () => state,
  };
};

const bytesOf = (encoded: ReturnType<typeof encodeEntry>): Uint8Array => {
  if (encoded.ok) {
    return encoded.bytes;
  }

  throw new Error(
    `the schema refuses an output: ${encoded.refusal.reason} ${encoded.refusal.field}`,
  );
};
