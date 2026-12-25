import type { CopyView } from "../src/core.ts";
import { changesIn } from "../src/damage.ts";
import { applyChanges, changesSize, objectSize } from "../src/document.ts";
import type { Document } from "../src/document.ts";
import type { Author, Change, Entry, Proposal, StoredChange } from "../src/messages.ts";
import { decodeEntry } from "../src/messages.ts";
import { clientOf, decideEdit, openModel } from "../src/model.ts";
import type { Copy, Decided, Model, State } from "../src/model.ts";
import { authorOf } from "../src/runs.ts";
import { Run } from "../src/run.ts";
import type { Op, Seen, Sent } from "../src/run.ts";
import { same, textSize } from "../src/values.ts";

interface Input {
  readonly sent: Sent;
  readonly before: State;
  readonly seen: Seen;
}

export interface EditMoment {
  readonly proposal: Proposal;
  readonly before: Copy;
  readonly decided: Decided;
  readonly floor: number;
  /** The answer that this number already has. */
  readonly first: "same digest" | "other digest" | null;
  readonly isSaved: boolean;
}

/** The last step of a sequence, as the model sees it. The core that failed has no part in it. */
export interface Moment {
  readonly op: Op;
  readonly earlier: ReadonlyArray<Op>;
  readonly before: State;
  readonly inputs: ReadonlyArray<Input>;
  readonly edits: ReadonlyArray<EditMoment>;
  /** Ids whose deletion this core got from the log, and did not decide itself. */
  readonly loadedDeletes: ReadonlySet<string>;
}

const take = (run: Run<Model>, op: Op): ReadonlyArray<Input> => {
  if (op.tag === "read") {
    run.readOutOfTurn(op.copy, op.turn, op.isLong);

    return [];
  }

  if (op.tag === "changes") {
    run.ask(op);

    return [];
  }

  const work = run.plan(op);

  if (work.fresh) {
    run.restart();
  }

  return work.inputs.map((sent) => {
    const before = run.core.state();

    return { sent, before, seen: run.send(sent) };
  });
};

const editsOf = (start: Copy, proposals: ReadonlyArray<Proposal>): ReadonlyArray<EditMoment> => {
  let copy = start;

  return proposals.map((proposal) => {
    const before = copy;
    const { clientId, number, digest } = proposal.edit;
    const { floor, settled } = clientOf(before, clientId);
    const answer = settled.get(number);
    const decided = decideEdit(before, proposal);
    copy = decided.copy;

    return {
      proposal,
      before,
      decided,
      floor,
      first: answer ? (same(answer.digest, digest) ? "same digest" : "other digest") : null,
      isSaved: answer?.outcome.case === "saved",
    };
  });
};

export const lastMoment = (ops: ReadonlyArray<Op>): Moment => {
  const op = ops.at(-1);

  if (!op) {
    throw new Error("an empty sequence has no last step");
  }

  const run = new Run(openModel);
  const earlier = ops.slice(0, -1);

  const loadedDeletes = new Set<string>();

  for (const one of earlier) {
    if (one.tag === "restart") {
      loadedDeletes.clear();
    }

    const good = take(run, one).filter(({ seen }) => seen.output.fault === null);

    for (const { kind } of loadedEntries({ inputs: good }).flatMap(changesIn)) {
      if (kind.case === "deleted") {
        loadedDeletes.add(kind.value.object.id);
      }
    }
  }

  const before = run.core.state();
  const inputs = take(run, op);

  const edits = inputs.flatMap(({ sent: { kind } }) =>
    (kind?.case === "decide" || kind?.case === "preview") && !before.open
      ? editsOf(before.confirmed, kind.value.proposals)
      : [],
  );

  return { op, earlier, before, inputs, edits, loadedDeletes };
};

export const settledDigest = (edit: EditMoment): Uint8Array | undefined =>
  clientOf(edit.before, edit.proposal.edit.clientId).settled.get(edit.proposal.edit.number)?.digest;

export const highestSettled = ({ before, proposal }: EditMoment): number =>
  Math.max(0, ...clientOf(before, proposal.edit.clientId).settled.keys());

export const isNew = ({ first, floor, proposal }: EditMoment): boolean =>
  first === null && proposal.edit.number >= floor;

export const reasonOf = ({ decided: { answer } }: EditMoment): number | null =>
  answer.outcome.case === "refused" ? answer.outcome.value.reason : null;

export const storedOf = ({ decided }: EditMoment): ReadonlyArray<StoredChange> =>
  decided.entry?.kind.case === "edit" ? decided.entry.kind.value.changes : [];

const authorIn = ({ proposal: { sender, edit }, before }: EditMoment): Author =>
  authorOf(sender, edit, before.head + 1);

export const changesOf = ({ proposal }: EditMoment): ReadonlyArray<Change> => proposal.edit.changes;

/** What all changes would store if an entry had no limit. */
export const unlimited = (edit: EditMoment): ReadonlyArray<StoredChange> | null => {
  const { document } = edit.before;
  const result = applyChanges(document, changesOf(edit), authorIn(edit));

  return result.tag === "changed" ? result.stored : null;
};

/** The first change that is refused, and the document directly before it. */
export const refusedIn = (
  edit: EditMoment,
): { readonly change: Change; readonly document: Document } | null => {
  let { document } = edit.before;

  for (const change of changesOf(edit)) {
    const result = applyChanges(document, [change], authorIn(edit));

    if (result.tag === "refused") {
      return { change, document };
    }

    ({ document } = result);
  }

  return null;
};

export const sizeOfGoodPart = (edit: EditMoment): number => {
  const { document } = edit.before;
  const start = applyChanges(document, changesOf(edit).slice(0, -1), authorIn(edit));

  return start.tag === "changed" ? changesSize(start.stored) : 0;
};

export const namesIn = (stored: ReadonlyArray<StoredChange>): number =>
  stored.reduce(
    (size, { kind }) =>
      kind.case === "fieldSet"
        ? size + textSize(kind.value.objectId) + textSize(kind.value.field.name)
        : size,
    0,
  );

export const heldSize = (document: Document, id: string): number => {
  const object = document.objects.get(id);

  if (!object) {
    return 0;
  }

  const fields = [...object.fields].map(([name, { value }]) => ({ name, value }));

  return objectSize({ id, type: object.type, fields });
};

export const loadedEntries = ({ inputs }: Pick<Moment, "inputs">): ReadonlyArray<Entry> =>
  inputs.flatMap(({ sent: { kind } }) =>
    kind?.case === "load"
      ? kind.value.entries.flatMap((bytes) => {
          const entry = decodeEntry(bytes);

          return entry.ok ? [entry.value] : [];
        })
      : [],
  );

export const decidedAfter = ({ inputs }: Moment): CopyView | undefined =>
  inputs.at(-1)?.seen.decided;
