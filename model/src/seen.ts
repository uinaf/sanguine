import { lastNumber } from "./messages.ts";
import type { Proposal } from "./messages.ts";
import { decideEdit, openModel } from "./model.ts";
import type { Copy, Model } from "./model.ts";
import { Run } from "./run.ts";
import type { InputOp, Op, Seen } from "./run.ts";
import type { Output } from "./core.ts";

const nothing = { head: 0, objects: [], deletedIds: [], clients: [] };

class Unread extends Run<Model> {
  override look(output: Output): Seen {
    return { output, decided: nothing, confirmed: nothing, shown: [] };
  }
}

const isAsked = ({ sender, edit }: Proposal): boolean =>
  sender.agent !== undefined && edit.changes.length > 0;

/** The edit of an agent that has read everything up to this head, in the present history. */
export const upTo = (proposal: Proposal, head: number): Proposal => ({
  ...proposal,
  seenCountsTo: lastNumber,
  edit: {
    ...proposal.edit,
    seenIn: "h1",
    changes: proposal.edit.changes.map((change) => ({ ...change, seenUpTo: head })),
  },
});

const seeAll = (
  start: Copy,
  proposals: ReadonlyArray<Proposal>,
  heldIds: ReadonlyArray<string> = [],
): ReadonlyArray<Proposal> => {
  const held = new Set(heldIds);
  let copy = start;

  return proposals.map((one) => {
    const next = isAsked(one) && one.edit.seenIn === "" ? upTo(one, copy.head) : one;
    ({ copy } = decideEdit(copy, next, { held }));

    return next;
  });
};

const seeInput = ({ core }: Run<Model>, op: InputOp): InputOp => {
  if (op.tag === "decide") {
    return { ...op, proposals: seeAll(core.state().decided, op.proposals, op.heldIds) };
  }

  if (op.tag === "load") {
    return { ...op, proposals: seeAll(core.state().confirmed, op.proposals, op.heldIds) };
  }

  return op.tag === "preview"
    ? { ...op, proposals: seeAll(core.state().confirmed, op.proposals) }
    : op;
};

const hasAgent = (op: Op): boolean =>
  op.tag === "interrupt" ? hasAgent(op.by) : "proposals" in op && op.proposals.some(isAsked);

/**
 * In most cases an agent has seen everything. So a change of an agent gets the head right before it,
 * when its edit names no history.
 */
export const seeing = (ops: ReadonlyArray<Op>): ReadonlyArray<Op> => {
  if (!ops.some(hasAgent)) {
    return ops;
  }

  const run = new Unread(openModel());

  return ops.map((op) => {
    const next = op.tag === "interrupt" ? { ...op, by: seeInput(run, op.by) } : op;
    const seen = "headOff" in next || "proposals" in next ? seeInput(run, next) : next;
    const work = run.plan(seen, openModel());

    if (work.fresh) {
      run.restart(openModel());
    }

    for (const sent of work.inputs) {
      run.send(sent);
    }

    return seen;
  });
};
