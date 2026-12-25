import { encodeInput, quiet, readChanges, readShown, readView, send } from "./core.ts";
import type { Core, CopyView, Entries, OpenCore, Output } from "./core.ts";
import { failureOf } from "./failure.ts";
import type { Failure } from "./failure.ts";
import { Fault, lastNumber, maxCount, maxLevels, RefusalReason, usualTime } from "./messages.ts";
import type { SettledNumber } from "./messages.ts";
import { chunks, entriesOf, Run } from "./run.ts";
import type { Op, Seen, Sent } from "./run.ts";
import { findDifference, same } from "./values.ts";
import type { Part } from "./values.ts";
import { SecondReader, writersIn } from "./second-reader.ts";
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
  shownResets: "the shown copy is the confirmed one unless a preview is in use",
  lastPreview: "an older preview leaves no trace",
  savedOnce: "an edit is saved at most once",
  createdOnce: "an object id is created at most once",
  pageOrder: "a page out of turn is refused",
  deletable: "deleting one object is never refused for its size",
  writers: "the entries alone say what each place and point is, and who wrote each property",
  tree: "the objects of each copy are a tree of at most 64 levels",
  seenParent: "a saved change found its object where the person saw it",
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
  readonly wrongWriters?: Failure | null;
  readonly steps: readonly [Step, ...Array<Step>];
  readonly log: ReadonlyArray<Uint8Array>;
}

/** Checks a core against itself. The model has no part in it. */
export const checkInvariants = (openCore: OpenCore, ops: ReadonlyArray<Op>): Failure | null => {
  const attempt = {};
  const open = () => openCore(attempt);

  try {
    const record = play(open, ops);

    return (
      record.failure ??
      checkSteps(record.steps) ??
      checkLog(record) ??
      checkReload(open, record) ??
      record.wrongWriters ??
      checkAgain(open, record.steps)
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

const play = (open: () => Core, ops: ReadonlyArray<Op>): Played => {
  const run = new Run<Core>(open);
  const steps: [Step, ...Array<Step>] = [{ op: 0, sent: null, seen: run.look(quiet) }];
  const reader = new SecondReader();
  let wrongWriters: Failure | null = null;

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
      const { fault, seen } = run.readOutOfTurn(wanted.copy, wanted.turn, wanted.isLong);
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

    const work = run.plan(wanted);

    if (work.fresh) {
      steps.push({ op, sent: null, seen: run.restart() });
      reader.startAgain();
    }

    for (const sent of work.inputs) {
      const step: Step = { op, sent, seen: run.send(sent) };
      steps.push(step);

      if (sent.kind?.case === "decide" && step.seen.output.toStore) {
        const unseen = reader.unseen(run.open, sent.kind.value.proposals);
        const where = `${invariants.seenParent}: ${unseen?.id}`;

        wrongWriters ??= unseen && {
          ...{ step: op, op: null, how: "breaks a rule", where },
          ...{ expected: unseen.from, got: unseen.parent },
        };
      }

      reader.follow(run.log);
      wrongWriters ??= checkWriters(reader, run.open, step);
    }
  }

  return { steps, log: run.log, failure: null, wrongWriters };
};

const checkWriters = (
  reader: SecondReader,
  open: ReadonlyArray<Uint8Array>,
  step: Step,
): Failure | null => {
  const { confirmed, decided } = step.seen;
  const expected = { confirmed: reader.writers(), decided: reader.writers(open) };
  const got = { confirmed: writersIn(confirmed), decided: writersIn(decided) };

  return same(expected, got) ? null : broken(step, invariants.writers, expected, got);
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

    if (!isOpen && !same(seen.decided, seen.confirmed)) {
      return broken(step, invariants.equalCopies, seen.confirmed, seen.decided);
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

const checkLog = ({ steps, log }: Played): Failure | null => {
  const last = lastOf(steps);
  const places = new Map<string, number>();
  const created = new Set<string>();

  for (const [at, { kind: entry }] of entriesOf(log).entries()) {
    if (entry.case !== "edit") {
      return broken(last, invariants.reload, "edit", entry.case);
    }

    const { clientId, number, changes } = entry.value;
    const key = JSON.stringify([clientId, number]);
    const place = places.get(key);

    if (place !== undefined) {
      return broken(last, invariants.savedOnce, place, at + 1);
    }

    places.set(key, at + 1);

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

const contentOf = ({ head, objects, deletedIds }: CopyView) => ({ head, objects, deletedIds });

const checkReload = (open: () => Core, { steps, log }: Played): Failure | null => {
  const last = lastOf(steps);

  const wrong = (expected: Part, got: Part): Failure =>
    broken(last, invariants.reload, expected, got);

  const { confirmed } = last.seen;
  const fresh = open();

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

  for (const { floor, settled } of now.clients) {
    if (floor !== 1) {
      return wrong("floor 1", floor);
    }

    const refused = settled.find(({ outcome }) => outcome.case !== "saved");

    if (refused) {
      return wrong("only saved numbers", refused);
    }
  }

  for (const { clientId, settled } of confirmed.clients) {
    const again = settledIn(now, clientId);

    for (const one of settled) {
      if (one.outcome.case !== "saved") {
        continue;
      }

      const other = again.find(({ number }) => number === one.number);

      if (!same(one, other)) {
        return wrong(one, other);
      }
    }
  }

  return null;
};

const isShownPreview = (step: Step | undefined): boolean =>
  step?.sent?.kind?.case === "preview" && step.seen.output.fault === null;

interface Change {
  readonly inputOf: (sent: Sent) => Uint8Array;
  readonly partOf: (output: Output) => Output;
}

const asItWas: Change = { inputOf: ({ bytes }) => bytes, partOf: (output) => output };

const otherTime = (savedAt: number): number => (savedAt === lastNumber ? 1 : lastNumber);

const withoutTimes = (entries: Entries | null): Entries | null =>
  entries && {
    ...entries,
    entries: entries.entries.map((entry) => ({ ...entry, savedAt: usualTime })),
  };

const atAnotherTime: Change = {
  inputOf: ({ kind, bytes }) =>
    kind?.case === "decide"
      ? encodeInput({
          case: "decide",
          value: { ...kind.value, savedAt: otherTime(kind.value.savedAt) },
        })
      : bytes,
  partOf: (output) => ({
    ...output,
    toStore: withoutTimes(output.toStore),
    toSend: withoutTimes(output.toSend),
  }),
};

const checkAgain = (open: () => Core, steps: Played["steps"]): Failure | null => {
  const replay = (
    where: Invariant,
    isLeftOut: (step: Step, next: Step | undefined) => boolean,
    look: "everything" | "lasting" | "previews",
    played: ReadonlyArray<Step> = steps,
    { inputOf, partOf }: Change = asItWas,
  ): Failure | null => {
    let core = open();

    for (const [at, step] of played.entries()) {
      if (step.after !== undefined) {
        const changes = readChanges(core, step.after);

        if (!same(step.seen.output.changes, changes)) {
          return broken(step, where, step.seen.output, { ...step.seen.output, changes });
        }

        continue;
      }

      if (!step.sent) {
        core = open();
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

  return (
    replay(invariants.repeatable, () => false, "everything") ??
    replay(invariants.lightRead, () => false, "previews") ??
    replay(invariants.lightChanges, () => false, "everything", inputs) ??
    replay(
      invariants.lightPreview,
      ({ sent }) => sent?.kind?.case === "preview",
      "lasting",
      inputs,
    ) ??
    replay(
      invariants.lastPreview,
      (step, next) => isShownPreview(step) && isShownPreview(next),
      "everything",
      inputs,
    ) ??
    replay(invariants.lightTime, () => false, "previews", inputs, atAnotherTime)
  );
};
