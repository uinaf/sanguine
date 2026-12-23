import { stopped } from "./compare.ts";
import type { Failure } from "./compare.ts";
import { encodeInput, quiet, readShown, readView, send } from "./core.ts";
import type { Core, CopyView, OpenCore } from "./core.ts";
import { maxSize, RefusalReason } from "./messages.ts";
import { Fault } from "./messages.ts";
import type { CanvasObject, SettledNumber } from "./messages.ts";
import { entriesOf, Run } from "./run.ts";
import type { Op, Seen, Sent } from "./run.ts";
import { findDifference, same } from "./values.ts";

/** Section 9 of SPEC.md. */
export const invariants = {
  equalCopies: "the copies are equal while no group is open",
  stillConfirmed: "the confirmed copy does not change while a group is open",
  repeatable: "the same inputs give the same outputs and views",
  reload: "a new core reads the same canvas from the log",
  lightPreview: "previews change nothing that lasts",
  lightRead: "reads change nothing",
  shownResets: "the shown copy is the confirmed one unless a preview is in use",
  lastPreview: "an older preview leaves no trace",
  savedOnce: "an edit is saved at most once",
  createdOnce: "an object id is created at most once",
  pageOrder: "a page out of turn is refused",
  deletable: "deleting one object is never refused for its size",
} as const;
export type Invariant = (typeof invariants)[keyof typeof invariants];

interface Step {
  readonly op: number;
  /** Null for a new core that has not read anything. */
  readonly sent: Sent | null;
  readonly seen: Seen;
}

interface Played {
  readonly failure: Failure | null;
  readonly steps: readonly [Step, ...Step[]];
  readonly log: readonly Uint8Array[];
}

/** Checks a core against itself. The model has no part in it. */
export const checkInvariants = (open: OpenCore, ops: readonly Op[]): Failure | null => {
  try {
    const record = play(open, ops);
    return (
      record.failure ??
      checkSteps(record.steps) ??
      checkLog(record) ??
      checkReload(open, record) ??
      checkAgain(open, record.steps)
    );
  } catch (error) {
    return stopped(ops.length - 1, error);
  }
};

const broken = (step: Step, name: Invariant, expected: unknown, got: unknown): Failure => {
  const found = findDifference(expected, got);
  const where = found && found.path !== "" ? `${name}: ${found.path}` : name;
  return { step: step.op, where, expected: found?.model, got: found?.core };
};

const play = (open: OpenCore, ops: readonly Op[]): Played => {
  const run = new Run<Core>(open);
  const steps: [Step, ...Step[]] = [{ op: 0, sent: null, seen: run.look(quiet) }];
  for (const [op, wanted] of ops.entries()) {
    if (wanted.tag === "read") {
      const { fault, seen } = run.readOutOfTurn(wanted.copy, wanted.turn);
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
    if (work.fresh) steps.push({ op, sent: null, seen: run.restart() });
    for (const sent of work.inputs) steps.push({ op, sent, seen: run.send(sent) });
  }
  return { steps, log: run.log, failure: null };
};

const checkSteps = (steps: readonly Step[]): Failure | null => {
  let isOpen = false;
  let confirmed: CopyView | null = null;
  let shown: readonly CanvasObject[] = [];

  for (const step of steps) {
    const { sent, seen } = step;
    const isFault = seen.output.fault !== null;
    if (!isFault) isOpen = seen.output.toStore !== null;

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
    const undeletable = checkDelete(step);
    if (undeletable) return undeletable;
    ({ confirmed, shown } = seen);
  }
  return null;
};

const checkDelete = (step: Step): Failure | null => {
  const { sent, seen } = step;
  if (sent?.kind?.case !== "decide") return null;
  if (seen.confirmed.objects.some((object) => sizeOf(object) > maxSize.canvasObject)) return null;

  for (const [at, { edit }] of sent.kind.value.proposals.entries()) {
    const outcome = seen.output.answers[at]?.outcome;
    if (edit.changes.length !== 1 || edit.changes[0]?.kind.case !== "delete") continue;
    if (outcome?.case !== "refused") continue;
    const isFirst = settledIn(seen.decided, edit.clientId).some(
      ({ number, digest }) => number === edit.number && same(digest, edit.digest),
    );
    const { reason } = outcome.value;
    const isSize = reason === RefusalReason.objectTooLarge || reason === RefusalReason.editTooLarge;
    if (isFirst && isSize) return broken(step, invariants.deletable, "another answer", outcome);
  }
  return null;
};

const settledIn = (view: CopyView, clientId: string): readonly SettledNumber[] =>
  view.clients.find((client) => client.clientId === clientId)?.settled ?? [];

const sizeOf = ({ id, type, fields }: CanvasObject): number => {
  let size = 256 + Buffer.byteLength(id) + Buffer.byteLength(type);
  for (const { name, value } of fields) {
    size += 256 + Buffer.byteLength(name);
    if (value.kind.case === "text") size += Buffer.byteLength(value.kind.value);
    if (value.kind.case === "data") size += value.kind.value.length;
  }
  return size;
};

const lastOf = (steps: Played["steps"]): Step => steps.at(-1) ?? steps[0];

const checkLog = ({ steps, log }: Played): Failure | null => {
  const last = lastOf(steps);
  const places = new Map<string, number>();
  const created = new Set<string>();

  for (const [at, { clientId, editNumber, changes }] of entriesOf(log).entries()) {
    const key = JSON.stringify([clientId, editNumber]);
    const place = places.get(key);
    if (place !== undefined) return broken(last, invariants.savedOnce, place, at + 1);
    places.set(key, at + 1);
    for (const { kind } of changes) {
      if (kind.case !== "created") continue;
      const { objectId } = kind.value;
      if (created.has(objectId)) {
        return broken(last, invariants.createdOnce, "one create", objectId);
      }
      created.add(objectId);
    }
  }
  return null;
};

const checkReload = (open: OpenCore, { steps, log }: Played): Failure | null => {
  const last = lastOf(steps);
  const wrong = (expected: unknown, got: unknown): Failure =>
    broken(last, invariants.reload, expected, got);
  const { confirmed } = last.seen;
  const fresh = open();
  const load = encodeInput({ case: "load", value: { after: 0, entries: log } });
  const { fault } = send(fresh, load).output;
  if (fault !== null) return wrong("no fault", fault);

  const now = readView(fresh, "confirmed");
  const contentOf = ({ head, objects, deletedIds }: CopyView) => ({ head, objects, deletedIds });
  if (!same(contentOf(confirmed), contentOf(now))) {
    return wrong(contentOf(confirmed), contentOf(now));
  }
  for (const { floor, settled } of now.clients) {
    if (floor !== 1) return wrong("floor 1", floor);
    const refused = settled.find(({ outcome }) => outcome.case !== "saved");
    if (refused) return wrong("only saved numbers", refused);
  }
  for (const { clientId, settled } of confirmed.clients) {
    const again = settledIn(now, clientId);
    for (const one of settled) {
      if (one.outcome.case !== "saved") continue;
      const other = again.find(({ number }) => number === one.number);
      if (!same(one, other)) return wrong(one, other);
    }
  }
  return null;
};

const isShownPreview = (step: Step | undefined): boolean =>
  step?.sent?.kind?.case === "preview" && step.seen.output.fault === null;

const checkAgain = (open: OpenCore, steps: Played["steps"]): Failure | null => {
  const replay = (
    where: Invariant,
    isLeftOut: (step: Step, next: Step | undefined) => boolean,
    look: "everything" | "lasting" | "nothing",
  ): Failure | null => {
    let core = open();
    for (const [at, step] of steps.entries()) {
      if (!step.sent) {
        core = open();
        continue;
      }
      if (isLeftOut(step, steps[at + 1])) continue;
      const { output } = send(core, step.sent.bytes);
      const isLast = at === steps.length - 1;
      const again: Seen = {
        ...step.seen,
        output,
        ...((look !== "nothing" || isLast) && {
          decided: readView(core, "decided"),
          confirmed: readView(core, "confirmed"),
        }),
        ...((look === "everything" || (look === "nothing" && isLast)) && { shown: readShown(core) }),
      };
      if (!same(step.seen, again)) return broken(step, where, step.seen, again);
    }
    return null;
  };

  return (
    replay(invariants.repeatable, () => false, "everything") ??
    replay(invariants.lightRead, () => false, "nothing") ??
    replay(invariants.lightPreview, ({ sent }) => sent?.kind?.case === "preview", "lasting") ??
    replay(
      invariants.lastPreview,
      (step, next) => isShownPreview(step) && isShownPreview(next),
      "everything",
    )
  );
};
