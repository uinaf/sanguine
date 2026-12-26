import { largestName } from "@sanguine.build/core/inside";
import {
  askAllParts,
  comparePart,
  encodeInput,
  isRightSnapshot,
  quiet,
  readChanges,
  readShown,
  readView,
  send,
  takenOf,
} from "./core.ts";
import type { Core, CopyView, Entries, OpenCore, Output } from "./core.ts";
import { failureOf, RuleBroken } from "./failure.ts";
import type { Failure } from "./failure.ts";
import {
  decodeSnapshotPart,
  DropReason,
  Fault,
  lastNumber,
  maxCount,
  maxLevels,
  RefusalReason,
  RunEnd,
  usualTime,
  decodeEntry,
} from "./messages.ts";
import type { Author, Proposal, SettledNumber } from "./messages.ts";
import { chunks, entriesOf, needsAnother, Run } from "./run.ts";
import type { Comparison, Op, Seen, Sent } from "./run.ts";
import { anyPass } from "./passes.ts";
import { findDifference, same } from "./values.ts";
import type { Part } from "./values.ts";
import { clientsIn, fieldsIn, runRules, SecondReader } from "./second-reader.ts";
import type { NamedObject } from "./writers.ts";

/** Section 9 of SPEC.md. */
export const invariants = {
  equalCopies: "the copies are equal while no group is open",
  stillConfirmed: "the confirmed copy does not change while a group is open",
  repeatable: "the same inputs give the same outputs and views",
  reload: "a new core reads the same canvas from the log",
  lightPreview: "previews change nothing that lasts",
  lightRead: "reads change nothing",
  lightChanges: "reading what changed changes nothing",
  oldAndChanges: "the old view with the changes is the new view",
  fewRefusals: "only the newest refusals stay while no group is open",
  shownResets: "the shown copy is the confirmed one unless a preview is in use",
  lastPreview: "an older preview leaves no trace",
  savedOnce: "an edit is saved at most once",
  named: "a group names each edit that it took in order, with the entry that it made",
  createdOnce: "an object id is created at most once",
  pageOrder: "a page out of turn is refused",
  deletable: "deleting one object is never refused for its size",
  fields: "the entries alone say what each property is and who wrote it",
  sameStops: "a new core knows each last Stop",
  sameRuns: "a new core gives the same answers about every run",
  lightSnapshot: "reading and comparing a snapshot changes nothing",
  sameSnapshot: "a replay finds each part of a snapshot equal",
  sameOpened: "a core from a snapshot has the same canvas as one from the log",
  wrongSnapshot: "a comparison finds each thing that is wrong",
  sameUndos: "a core from a snapshot undoes each run as one from the log",
  usableSnapshot: "a core opens from each snapshot that a comparison finds right",
  tree: "the objects of each copy are a tree of at most 64 levels",
  ...runRules,
  lightTime: "a time changes nothing except the time of the entries",
} as const;

export type Invariant = (typeof invariants)[keyof typeof invariants];

interface Step {
  readonly op: number;
  readonly sent: Sent | null;
  readonly seen: Seen;
  readonly after?: number;
}

interface Played {
  readonly failure: Failure | null;
  readonly wrongEntries?: Failure | null;
  readonly core?: Core;
  readonly steps: readonly [Step, ...Array<Step>];
  readonly log: ReadonlyArray<Uint8Array>;
}

/** Checks a core against itself. The model has no part in it. */
export const checkInvariants = async (
  open: OpenCore,
  ops: ReadonlyArray<Op>,
): Promise<Failure | null> => {
  try {
    const record = await play(open, ops);

    return (
      record.failure ??
      checkSteps(record.steps) ??
      checkLog(record) ??
      (await checkReload(open, record)) ??
      record.wrongEntries ??
      (await checkAgain(open, record.steps)) ??
      (await checkRuns(open, record))
    );
  } catch (error) {
    if (error instanceof Error) {
      return failureOf(error, ops.length - 1, null);
    }

    throw error;
  }
};

const broken = (step: Step, name: Invariant, expected: Part, got: Part): Failure => {
  const found = findDifference(expected, got);
  const where = found && found.path !== "" ? `${name}: ${found.path}` : name;

  return {
    step: step.op,
    op: null,
    how: "breaks a rule",
    where,
    expected: found?.model,
    got: found?.core,
  };
};

const play = async (open: OpenCore, ops: ReadonlyArray<Op>): Promise<Played> => {
  const run = new Run(await open());
  const steps: [Step, ...Array<Step>] = [{ op: 0, sent: null, seen: run.look(quiet) }];
  const reader = new SecondReader();
  let wrongEntries: Failure | null = null;
  let isDamaged = false;
  let begunWith = run.log;

  for (const [op, wanted] of ops.entries()) {
    if (wanted.tag === "changes") {
      const before = lastOf(steps).seen;
      const seen = run.ask(wanted);
      const step: Step = { op, sent: null, seen, after: run.host.asked };
      const view = run.host.view();

      if (!same({ ...before, output: quiet }, { ...seen, output: quiet })) {
        const expected = { ...before, output: seen.output };

        return {
          steps,
          log: run.log,
          failure: broken(step, invariants.lightChanges, expected, seen),
        };
      }

      if (view && !same(seen.shown, view)) {
        return {
          steps,
          log: run.log,
          failure: broken(step, invariants.oldAndChanges, seen.shown, view),
        };
      }

      steps.push(step);

      continue;
    }

    if (wanted.tag === "read") {
      const { fault, seen } = run.readOutOfTurn(
        wanted,
        needsAnother(wanted) ? await open() : undefined,
      );

      const step: Step = { op, sent: null, seen };

      if (fault !== Fault.readInterrupted) {
        const failure = broken(step, invariants.pageOrder, Fault.readInterrupted, fault);

        return { steps, log: run.log, failure };
      }

      const before = lastOf(steps).seen;

      if (!same({ ...before, output: quiet }, seen)) {
        return { steps, log: run.log, failure: broken(step, invariants.lightRead, before, seen) };
      }

      continue;
    }

    if (wanted.tag === "ends") {
      const before = lastOf(steps).seen;
      const seen = run.readEndsOutOfTurn(wanted.turn);

      if (!same({ ...before, output: quiet }, seen)) {
        const step: Step = { op, sent: null, seen };

        return { steps, log: run.log, failure: broken(step, invariants.lightRead, before, seen) };
      }

      continue;
    }

    if (wanted.tag === "part" || wanted.tag === "check") {
      const before = lastOf(steps).seen;
      const isPart = wanted.tag === "part";
      const taken = isPart ? run.take(wanted.turn) : null;
      const comparison = isPart ? null : run.comparison(wanted, await open());
      const seen = taken?.seen ?? (comparison ? run.compare(comparison, await open()) : before);
      const step: Step = { op, sent: null, seen };
      const now = { ...seen, output: quiet };

      if (!same({ ...before, output: quiet }, now)) {
        return {
          steps,
          log: run.log,
          failure: broken(step, invariants.lightSnapshot, before, now),
        };
      }

      begunWith = taken?.isNew === true ? run.log : begunWith;
      const isWhole = taken?.more === false;

      const failure =
        (isWhole ? await checkSnapshot(open, step, taken.parts, begunWith) : null) ??
        (comparison
          ? ((await checkUsable(open, step, comparison)) ?? checkVerdict(step, comparison))
          : null);

      if (failure) {
        return { steps, log: run.log, failure };
      }

      continue;
    }

    const work = run.plan(wanted, needsAnother(wanted) ? await open() : undefined);

    if (work.fresh) {
      steps.push({ op, sent: null, seen: run.restart(await open()) });
      reader.startAgain();
    }

    for (const sent of work.inputs) {
      const before = lastOf(steps).seen.decided;
      const step: Step = { op, sent, seen: run.send(sent) };
      steps.push(step);
      isDamaged ||= sent.isDamaged && step.seen.output.fault === null;

      if (!wrongEntries && !isDamaged) {
        wrongEntries = checkEntries(reader, run, step, before);
      }
    }
  }

  return { steps, log: run.log, failure: null, wrongEntries, core: run.core };
};

const checkVerdict = (step: Step, { isWrong }: Comparison): Failure | null => {
  const compared = step.seen.output.compared ?? [];

  if (isWrong !== isRightSnapshot(compared)) {
    return null;
  }

  const rule = isWrong ? invariants.wrongSnapshot : invariants.sameSnapshot;

  return broken(step, rule, isWrong ? "a part that is not equal" : "only equal parts", compared);
};

const checkUsable = async (
  open: OpenCore,
  step: Step,
  comparison: Comparison,
): Promise<Failure | null> => {
  const compared = step.seen.output.compared ?? [];
  const given = comparison.parts.flatMap((part) => (part === "a page" ? [] : [part]));

  const read = given.flatMap((part) => {
    const decoded = decodeSnapshotPart(part);

    return decoded.ok ? [decoded.value] : [];
  });

  const parts = given.slice(read.findLastIndex(({ number }) => number === 0));

  if (!isRightSnapshot(compared)) {
    return null;
  }

  const core = await open();

  const faults = parts.map(
    (part) => send(core, encodeInput({ case: "loadPart", value: { part } })).output.fault,
  );

  return faults.every((fault) => fault === null)
    ? null
    : broken(step, invariants.usableSnapshot, "only parts that fit", faults);
};

const loadedWith = async (open: OpenCore, log: ReadonlyArray<Uint8Array>): Promise<Core> => {
  const core = await open();

  for (const { bytes } of chunks(log, maxCount.entries)) {
    send(core, bytes);
  }

  return core;
};

const undosOf = (core: Core, log: ReadonlyArray<Uint8Array>): ReadonlyArray<Part> =>
  runsIn(log).map(({ run }, at) => {
    const sender = { id: "ann" };
    const edit = { ...emptyEdit, number: at + 1, request: undoOf(run) };
    const proposals = [{ ...anyPass, sender, oldestOpenEdit: 1, edit }];
    const value = { proposals, savedAt: usualTime, heldIds: [] };
    const { answers, toStore } = send(core, encodeInput({ case: "decide", value })).output;

    if (toStore) {
      const head = toStore.after + toStore.entries.length;
      const drop = { head, reason: DropReason.forget };
      send(core, encodeInput({ case: "dropped", value: drop }));
    }

    return { run, answers, entries: toStore?.entries ?? [] };
  });

const checkSnapshot = async (
  open: OpenCore,
  step: Step,
  parts: ReadonlyArray<Uint8Array>,
  log: ReadonlyArray<Uint8Array>,
): Promise<Failure | null> => {
  const replayed = await loadedWith(open, log);
  const compared = parts.map((part) => comparePart(replayed, part));

  if (!isRightSnapshot(compared)) {
    return broken(step, invariants.sameSnapshot, "only equal parts", compared);
  }

  const opened = await open();

  for (const part of parts) {
    send(opened, encodeInput({ case: "loadPart", value: { part } }));
  }

  const expected = readView(replayed, "confirmed");
  const got = readView(opened, "confirmed");

  if (!same(expected, got)) {
    return broken(step, invariants.sameOpened, expected, got);
  }

  const undos = [replayed, opened].map((core) => undosOf(core, log));

  if (!same(undos[0], undos[1])) {
    return broken(step, invariants.sameUndos, undos[0], undos[1]);
  }

  const again = askAllParts(opened).map((part) => comparePart(replayed, part));

  return isRightSnapshot(again)
    ? null
    : broken(step, invariants.sameOpened, "only equal parts", again);
};

const checkEntries = (
  reader: SecondReader,
  { log, open }: Run<Core>,
  step: Step,
  before: CopyView,
): Failure | null => {
  try {
    reader.follow(log);
    const { confirmed, decided } = step.seen;
    const expected = { confirmed: reader.fields(), decided: reader.fields(open) };
    const got = { confirmed: fieldsIn(confirmed), decided: fieldsIn(decided) };
    const { kind } = step.sent ?? {};

    if (kind?.case === "decide") {
      reader.checkPasses(kind.value.proposals, step.seen.output.fault === Fault.accessEnded);
    }

    if (kind?.case === "decide" && step.seen.output.fault === null) {
      const taken = takenOf(kind.value.proposals, step.seen.output);
      reader.checkEnd(open, kind.value.proposals, taken.length, confirmed);
      reader.checkGroup(open, { ...kind.value, proposals: taken }, refusedSince(before, decided));
    }

    if (!same(expected, got)) {
      return broken(step, invariants.fields, expected, got);
    }

    if (!same(reader.accessEnds(), confirmed.accessEnds)) {
      return broken(step, invariants.access, reader.accessEnds(), confirmed.accessEnds);
    }

    const clients = { confirmed: reader.clients(), decided: reader.clients(open) };
    const known = { confirmed: clientsIn(confirmed), decided: clientsIn(decided) };

    return same(clients, known) ? null : broken(step, invariants.floors, clients, known);
  } catch (error) {
    if (error instanceof Error && RuleBroken.is(error)) {
      return failureOf(error, step.op, null);
    }

    throw error;
  }
};

const refusedSince =
  (before: CopyView, decided: CopyView) =>
  ({ edit: { clientId, number } }: Proposal): RefusalReason | null => {
    const outcome = outcomeIn(decided, clientId, number);
    const isNew = outcomeIn(before, clientId, number) === undefined;

    return isNew && outcome?.case === "refused" ? outcome.value.reason : null;
  };

const isQuestion = ({ after }: Step): boolean => after !== undefined;

const checkSteps = (steps: ReadonlyArray<Step>): Failure | null => {
  let isOpen = false;
  let confirmed: CopyView | null = null;
  let decided: CopyView | null = null;
  let shown: ReadonlyArray<NamedObject> = [];

  for (const step of steps) {
    if (isQuestion(step)) {
      continue;
    }

    const { sent, seen } = step;
    const isFault = seen.output.fault !== null;

    if (!isFault) {
      isOpen = seen.output.toStore !== null;
    }

    const { accessEnds } = seen.confirmed;

    if (!isOpen && !same({ ...seen.decided, accessEnds }, seen.confirmed)) {
      return broken(step, invariants.equalCopies, seen.confirmed, seen.decided);
    }

    if (!isOpen && !keepsFewRefusals(seen.confirmed)) {
      return broken(step, invariants.fewRefusals, "at most 10,000, and no empty client", "more");
    }

    if (isOpen && !same(confirmed, seen.confirmed)) {
      return broken(step, invariants.stillConfirmed, confirmed, seen.confirmed);
    }

    const expected = isFault ? shown : seen.confirmed.objects;
    const isPreview = !isFault && sent?.kind?.case === "preview";

    if (!isPreview && !same(expected, seen.shown)) {
      return broken(step, invariants.shownResets, expected, seen.shown);
    }

    const wrongTree = checkTree(step);

    if (wrongTree) {
      return wrongTree;
    }

    const unnamed = checkNames(step);

    if (unnamed) {
      return unnamed;
    }

    const undeletable = checkDelete(decided, step);

    if (undeletable) {
      return undeletable;
    }

    ({ confirmed, decided, shown } = seen);
  }

  return null;
};

const checkTree = (step: Step): Failure | null => {
  const { confirmed, decided, shown } = step.seen;

  for (const objects of new Set([confirmed.objects, decided.objects, shown])) {
    const parents = new Map(objects.map(({ id, place }) => [id, place.parentId]));

    for (const { id } of objects) {
      let level = 1;

      for (let at = parents.get(id); at !== ""; at = parents.get(at)) {
        level += 1;

        if (at === undefined || level > maxLevels.canvasObject) {
          const got = at === undefined ? "no such parent" : "more levels, or a loop";

          return {
            ...{ step: step.op, op: null, how: "breaks a rule" },
            ...{ where: `${invariants.tree}: ${id}`, expected: maxLevels.canvasObject, got },
          };
        }
      }
    }
  }

  return null;
};

const keepsFewRefusals = ({ clients }: CopyView): boolean =>
  clients.every(({ settled }) => settled.length > 0) &&
  clients.flatMap(({ settled }) => settled).filter(({ outcome }) => outcome.case !== "saved")
    .length <= 10_000;

const checkNames = (step: Step): Failure | null => {
  const { sent, seen } = step;
  const { toStore } = seen.output;

  if (sent?.kind?.case !== "decide" || !toStore) {
    return null;
  }

  const makers = toStore.entries.map(({ kind }) =>
    kind.case === "unknown" || kind.case === "accessEnded" || kind.case === "clientsForgotten"
      ? ""
      : JSON.stringify([kind.value.clientId, kind.value.number]),
  );

  const isNamed = new Set<string>();

  const taken = takenOf(sent.kind.value.proposals, seen.output);

  const expected = taken.map(({ edit: { clientId, number } }) => {
    const key = JSON.stringify([clientId, number]);
    const at = isNamed.has(key) ? -1 : makers.indexOf(key);
    isNamed.add(key);

    return { clientId, editNumber: number, position: at === -1 ? 0 : toStore.after + at + 1 };
  });

  return same(expected, toStore.decided)
    ? null
    : broken(step, invariants.named, expected, toStore.decided);
};

const checkDelete = (before: CopyView | null, { op, sent, seen }: Step): Failure | null => {
  if (!before || sent?.kind?.case !== "decide" || seen.output.fault !== null) {
    return null;
  }

  const isBefore = new Set<string>();

  for (const { edit } of sent.kind.value.proposals) {
    const { clientId, number, changes } = edit;
    const key = JSON.stringify([clientId, number]);
    const isRepeat = isBefore.has(key) || outcomeIn(before, clientId, number) !== undefined;
    isBefore.add(key);

    if (isRepeat || changes.length !== 1 || changes[0]?.kind.case !== "delete") {
      continue;
    }

    const outcome = outcomeIn(seen.decided, clientId, number);
    const reason = outcome?.case === "refused" ? outcome.value.reason : null;

    if (reason === RefusalReason.objectTooLarge || reason === RefusalReason.editTooLarge) {
      return {
        step: op,
        op: null,
        how: "breaks a rule",
        where: invariants.deletable,
        expected: "another answer",
        got: reason,
      };
    }
  }

  return null;
};

const outcomeIn = (
  view: CopyView,
  clientId: string,
  wanted: number,
): SettledNumber["outcome"] | undefined =>
  settledIn(view, clientId).find(({ number }) => number === wanted)?.outcome;

const settledIn = (view: CopyView, clientId: string): ReadonlyArray<SettledNumber> =>
  view.clients.find((client) => client.clientId === clientId)?.settled ?? [];

const lastOf = (steps: Played["steps"]): Step => steps.at(-1) ?? steps[0];

interface Place {
  readonly clientId: string;
  readonly at: number;
  readonly edit: string;
}

const placesUpTo = (places: ReadonlyMap<string, Place>, upTo: number): ReadonlyArray<Place> => {
  const young = new Set([...places.values()].flatMap((p) => (p.at > upTo ? [p.clientId] : [])));

  return [...places.values()].filter(({ clientId }) => !young.has(clientId));
};

const checkLog = ({ steps, log }: Played): Failure | null => {
  const last = lastOf(steps);
  let places = new Map<string, Place>();
  const forgotten = new Map<string, number>();
  const created = new Set<string>();

  for (const [at, { kind: entry }] of entriesOf(log).entries()) {
    if (entry.case === "unknown") {
      return broken(last, invariants.reload, "a known entry", entry.case);
    }

    if (entry.case === "clientsForgotten") {
      const gone = placesUpTo(places, entry.value.upTo);

      for (const place of gone) {
        forgotten.set(place.edit, place.at);
      }

      places = new Map([...places].filter(([, place]) => !gone.includes(place)));
      continue;
    }

    if (entry.case === "accessEnded") {
      continue;
    }

    const { clientId, number, digest } = entry.value;
    const changes = entry.case === "edit" ? entry.value.changes : [];
    const key = JSON.stringify([clientId, number]);
    const edit = JSON.stringify([clientId, String(digest)]);
    const place = places.get(key)?.at ?? forgotten.get(edit);

    if (place !== undefined) {
      return broken(last, invariants.savedOnce, place, at + 1);
    }

    places.set(key, { clientId, edit, at: at + 1 });

    for (const { kind } of changes) {
      if (kind.case !== "created") {
        continue;
      }

      const { objectId } = kind.value;

      if (created.has(objectId)) {
        return broken(last, invariants.createdOnce, "one create", objectId);
      }

      created.add(objectId);
    }
  }

  return null;
};

const contentOf = ({ head, objects, deletedIds, accessEnds }: CopyView) => ({
  head,
  objects,
  deletedIds,
  accessEnds,
});

const checkReload = async (open: OpenCore, { steps, log }: Played): Promise<Failure | null> => {
  const last = lastOf(steps);

  const wrong = (expected: Part, got: Part): Failure =>
    broken(last, invariants.reload, expected, got);

  const { confirmed } = last.seen;
  const fresh = await open();

  for (const { bytes } of chunks(log, log.length === 0 ? 0 : maxCount.entries)) {
    const { fault } = send(fresh, bytes).output;

    if (fault !== null) {
      return wrong("no fault", fault);
    }
  }

  const now = readView(fresh, "confirmed");

  if (!same(contentOf(confirmed), contentOf(now))) {
    return wrong(contentOf(confirmed), contentOf(now));
  }

  const refused = now.clients
    .flatMap(({ settled }) => settled)
    .find(({ outcome }) => outcome.case !== "saved");

  if (refused) {
    return wrong("only saved numbers", refused);
  }

  const expected = savedIn(confirmed);
  const got = savedIn(now);

  return same(expected, got) ? null : wrong(expected, got);
};

const savedIn = ({ clients }: CopyView) =>
  clients
    .map(({ settled, ...client }) => ({
      ...client,
      settled: settled.filter(({ outcome }) => outcome.case === "saved"),
    }))
    .filter(({ floor, settled }) => floor !== 1 || settled.length > 0);

const runsIn = (log: ReadonlyArray<Uint8Array>) =>
  entriesOf(log).flatMap(({ kind, writers: [author] }, at) =>
    kind.case === "runStarted" && author ? [{ run: at + 1, author }] : [],
  );

const emptyEdit = {
  clientId: "~probe",
  digest: new Uint8Array(32),
  changes: [],
  run: 0,
  countsIn: "",
  ...largestName,
};

const undoOf = (run: number) => ({ kind: { case: "undoRun", value: { run } } }) as const;

const probesOf = (log: ReadonlyArray<Uint8Array>): ReadonlyArray<Proposal> => {
  const runs = runsIn(log);

  const none = { run: log.length + 1, author: { id: "bot", agent: { run: 1, personId: "ann" } } };
  const asked = [...runs.slice(-mostProbed), none];

  return asked.flatMap(({ run, author }, at) => probe(run, author, 3 * at + 1));
};

const startsOf = (
  log: ReadonlyArray<Uint8Array>,
  { accessEnds }: CopyView,
): ReadonlyArray<Proposal> => {
  const last = Math.max(0, ...accessEnds.map(({ position }) => position));
  const from = Math.max(last, log.length - 50);
  const pairs = new Map(runsIn(log).map(({ author }) => [pairIn(author), author]));

  return [...pairs.values()].slice(-5).flatMap(({ id, agent }, pair) =>
    Array.from({ length: log.length - from + 1 }, (_, at) => ({
      ...anyPass,
      passPosition: from + at,
      sender: { id, ...(agent && { agent: { personId: agent.personId } }) },
      oldestOpenEdit: 1,
      edit: {
        ...emptyEdit,
        clientId: "~start",
        number: 51 * pair + at + 1,
        request: { kind: { case: "startRun", value: { name: "a", plannedObjects: 0 } } },
      },
    })),
  );
};

const pairIn = ({ id, agent }: Author): string => JSON.stringify([id, agent?.personId]);

const mostProbed = 80;

const probe = (run: number, { id, agent }: Author, number: number): ReadonlyArray<Proposal> => {
  const nowhere = {
    kind: { case: "delete", value: { objectId: "~nowhere", from: { parentId: "" } } },
    seenUpTo: 0,
  } as const;

  const end = { kind: { case: "endRun", value: { run, reason: RunEnd.stopped } } } as const;
  const ann = { id: "ann" };
  const sender = agent ? { id, agent: { personId: agent.personId } } : { id };

  return [
    {
      ...anyPass,
      sender,
      oldestOpenEdit: 1,
      edit: { ...emptyEdit, number, changes: [nowhere], run },
    },
    {
      ...anyPass,
      sender: ann,
      oldestOpenEdit: 1,
      edit: { ...emptyEdit, number: number + 1, request: end },
    },
    {
      ...anyPass,
      sender: ann,
      oldestOpenEdit: 1,
      edit: { ...emptyEdit, number: number + 2, request: undoOf(run) },
    },
  ];
};

const answersTo = (core: Core, proposals: ReadonlyArray<Proposal>): Output["answers"] => {
  const input = encodeInput({
    case: "decide",
    value: { proposals, savedAt: usualTime, heldIds: [] },
  });

  const { output } = send(core, input);

  if (!output.toStore) {
    return output.answers;
  }

  const head = output.toStore.after + output.toStore.entries.length;

  return send(core, encodeInput({ case: "stored", value: { head } })).output.answers;
};

const checkRuns = async (open: OpenCore, { steps, log, core }: Played): Promise<Failure | null> => {
  const last = lastOf(steps);

  if (!core) {
    return null;
  }

  if (last.seen.decided.head !== last.seen.confirmed.head) {
    const head = last.seen.decided.head ?? 0;
    send(core, encodeInput({ case: "dropped", value: { head, reason: DropReason.forget } }));
  }

  const fresh = await open();

  for (const { bytes } of chunks(log, log.length === 0 ? 0 : maxCount.entries)) {
    send(fresh, bytes);
  }

  const starts = startsOf(log, last.seen.confirmed);
  const started = [fresh, core].map((one) => answersTo(one, starts));

  if (!same(started[0], started[1])) {
    return broken(last, invariants.sameStops, started[0], started[1]);
  }

  const proposals = probesOf(log);
  const expected = answersTo(fresh, proposals);
  const got = answersTo(core, proposals);

  return same(expected, got) ? null : broken(last, invariants.sameRuns, expected, got);
};

const isShownPreview = (step: Step | undefined): boolean =>
  step?.sent?.kind?.case === "preview" && step.seen.output.fault === null;

interface Change {
  readonly inputOf: (sent: Sent) => Uint8Array;
  readonly partOf: (output: Output) => Output;
}

const asItWas: Change = { inputOf: ({ bytes }) => bytes, partOf: (output) => output };

const otherTime = (savedAt: number): number => (savedAt === lastNumber ? 1 : lastNumber);

const withoutTimes = ({ entries }: Entries): Entries["entries"] =>
  entries.map((entry) => ({ ...entry, savedAt: usualTime }));

const atAnotherTime: Change = {
  inputOf: ({ kind, bytes }) => {
    if (kind?.case === "decide") {
      const savedAt = otherTime(kind.value.savedAt);

      return encodeInput({ case: "decide", value: { ...kind.value, savedAt } });
    }

    if (kind?.case === "endAccess") {
      const savedAt = otherTime(kind.value.savedAt);

      return encodeInput({ case: "endAccess", value: { ...kind.value, savedAt } });
    }

    return bytes;
  },
  partOf: (output) => ({
    ...output,
    toStore: output.toStore && { ...output.toStore, entries: withoutTimes(output.toStore) },
    toSend: output.toSend && { ...output.toSend, entries: withoutTimes(output.toSend) },
  }),
};

const isForgetting = (bytes: Uint8Array): boolean => {
  const entry = decodeEntry(bytes);

  return entry.ok && entry.value.kind.case === "clientsForgotten";
};

const checkAgain = async (open: OpenCore, steps: Played["steps"]): Promise<Failure | null> => {
  const replay = async (
    where: Invariant,
    isLeftOut: (step: Step, next: Step | undefined) => boolean,
    look: "everything" | "lasting" | "previews",
    played: ReadonlyArray<Step> = steps,
    { inputOf, partOf }: Change = asItWas,
  ): Promise<Failure | null> => {
    let core = await open();

    for (const [at, step] of played.entries()) {
      if (step.after !== undefined) {
        const changes = readChanges(core, step.after);

        if (!same(step.seen.output.changes, changes)) {
          return broken(step, where, step.seen.output, { ...step.seen.output, changes });
        }

        continue;
      }

      if (!step.sent) {
        core = await open();
        continue;
      }

      if (isLeftOut(step, played[at + 1])) {
        continue;
      }

      const { output } = send(core, inputOf(step.sent));
      const isLast = at === played.length - 1;
      const isPreview = step.sent.kind?.case === "preview";
      const isFirstLook = look === "previews" && (isPreview || isLast);

      const again: Seen = {
        ...step.seen,
        output,
        ...(isFirstLook && { shown: readShown(core) }),
        ...((look !== "previews" || isLast) && {
          decided: readView(core, "decided"),
          confirmed: readView(core, "confirmed"),
        }),
        ...(look === "everything" && { shown: readShown(core) }),
      };

      const seen = { ...step.seen, output: partOf(step.seen.output) };

      if (!same(seen, { ...again, output: partOf(output) })) {
        return broken(step, where, seen, { ...again, output: partOf(output) });
      }
    }

    return null;
  };

  const inputs = steps.filter((step) => !isQuestion(step));

  const forgetsAt = inputs.findIndex(
    ({ sent }) =>
      sent?.kind?.case === "forgetClients" ||
      (sent?.kind?.case === "load" && sent.kind.value.entries.some(isForgetting)),
  );

  return (
    (await replay(invariants.repeatable, () => false, "everything")) ??
    (await replay(invariants.lightRead, () => false, "previews")) ??
    (await replay(invariants.lightChanges, () => false, "everything", inputs)) ??
    (await replay(
      invariants.lightPreview,
      ({ sent }) => sent?.kind?.case === "preview",
      "lasting",
      inputs,
    )) ??
    (await replay(
      invariants.lastPreview,
      (step, next) => isShownPreview(step) && isShownPreview(next),
      "everything",
      inputs,
    )) ??
    (await replay(
      invariants.lightTime,
      () => false,
      "previews",
      forgetsAt === -1 ? inputs : inputs.slice(0, forgetsAt),
      atAnotherTime,
    ))
  );
};
