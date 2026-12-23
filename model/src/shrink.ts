import type { Failure } from "./compare.ts";
import type { Change, Field, Proposal, Value } from "./messages.ts";
import type { Op } from "./run.ts";
import { valueOf } from "./values.ts";

export interface Shrunk {
  readonly ops: readonly Op[];
  readonly failure: Failure;
}

export type Check = (ops: readonly Op[]) => Failure | null;

/** Removes and simplifies as long as the same part of the output stays wrong. */
export const shrink = (
  ops: readonly Op[],
  first: Failure,
  check: Check,
  tries = 4000,
): Shrunk => {
  let best: Shrunk = { ops: ops.slice(0, first.step + 1), failure: first };
  let left = tries;

  const accept = (candidate: readonly Op[]): boolean => {
    left -= 1;
    const failure = check(candidate);
    if (!failure || partOf(failure) !== partOf(first)) return false;
    best = { ops: candidate.slice(0, failure.step + 1), failure };
    return true;
  };

  let isImproved = true;
  while (isImproved && left > 0) {
    isImproved = false;
    for (const pass of passes) {
      let at = 0;
      while (left > 0) {
        const candidate = pass(best.ops, at);
        if (!candidate) break;
        if (accept(candidate)) isImproved = true;
        else at += 1;
      }
    }
  }
  return best;
};

const partOf = (failure: Failure): string => failure.where.split(/[.[]/, 1)[0] ?? failure.where;

/** Gives the candidate with this number, or null when there are no more. */
type Pass = (ops: readonly Op[], at: number) => readonly Op[] | null;

const without = <T>(list: readonly T[]): readonly (readonly T[])[] => {
  const half = list.length >> 1;
  const halves = list.length > 3 ? [list.slice(half), list.slice(0, half)] : [];
  return [...halves, ...list.map((_, at) => list.toSpliced(at, 1))];
};

const withoutRun =
  (size: number): Pass =>
  (ops, at) =>
    at * size < ops.length ? [...ops.slice(0, at * size), ...ops.slice((at + 1) * size)] : null;

const choose =
  (candidates: (ops: readonly Op[]) => readonly (() => readonly Op[])[]): Pass =>
  (ops, at) =>
    candidates(ops)[at]?.() ?? null;

const eachOp = (simpler: (op: Op) => readonly Op[]): Pass =>
  choose((ops) =>
    ops.flatMap((op, at) => simpler(op).map((candidate) => () => ops.with(at, candidate))),
  );

const eachProposal = (simpler: (proposal: Proposal) => readonly Proposal[]): Pass =>
  eachOp((op) => {
    if (!("proposals" in op)) return [];
    return op.proposals.flatMap((proposal, at) =>
      simpler(proposal).map((candidate) => ({
        ...op,
        proposals: op.proposals.with(at, candidate),
      })),
    );
  });

const proposalsOf = (ops: readonly Op[]): readonly Proposal[] =>
  ops.flatMap((op) => ("proposals" in op ? op.proposals : []));

const simplerOps = (op: Op): readonly Op[] => {
  switch (op.tag) {
    case "decide":
    case "preview":
      return without(op.proposals).map((proposals) => ({ ...op, proposals }));
    case "load": {
      const fewer = without(op.proposals).map((proposals) => ({ ...op, proposals }));
      return [
        ...(op.damage === "none" ? [] : [{ ...op, damage: "none" as const }]),
        ...(op.afterOff === 0 ? [] : [{ ...op, afterOff: 0 }]),
        ...fewer,
      ];
    }
    case "stored":
      return op.headOff === 0 ? [] : [{ ...op, headOff: 0 }];
    case "dropped":
      return [
        ...(op.headOff === 0 ? [] : [{ ...op, headOff: 0 }]),
        ...(op.answer === "forget" ? [] : [{ ...op, answer: "forget" as const }]),
      ];
    case "restart":
      return [
        ...(op.chunk === 0 ? [] : [{ ...op, chunk: 0 }]),
        ...(op.landed ? [{ ...op, landed: false }] : []),
      ];
    case "strange":
    case "read":
      return [];
  }
};

const one: Value = valueOf({ case: "whole", value: 1 });
const two: Value = valueOf({ case: "whole", value: 2 });

const simplerValues = ({ kind }: Value): readonly Value[] => {
  switch (kind.case) {
    case "nothing":
    case "unknown":
      return [];
    case "whole":
      if (kind.value === 1) return [];
      return kind.value === 2 ? [one] : [one, two];
    case "flag":
      return [one];
    case "text": {
      const half = kind.value.slice(0, kind.value.length >> 1);
      return half === "" ? [one] : [one, valueOf({ case: "text", value: half })];
    }
    case "data": {
      const half = kind.value.slice(0, kind.value.length >> 1);
      return half.length === 0 ? [one] : [one, valueOf({ case: "data", value: half })];
    }
  }
};

const simplerFields = (field: Field): readonly Field[] => [
  ...(field.name === "x" ? [] : [{ ...field, name: "x" }]),
  ...simplerValues(field.value).map((value) => ({ ...field, value })),
];

const simplerChanges = ({ kind }: Change): readonly Change[] => {
  if (kind.case === "setField") {
    return simplerFields(kind.value.field).map((field) => ({
      kind: { case: "setField", value: { ...kind.value, field } },
    }));
  }
  if (kind.case !== "create") return [];
  const { type, fields } = kind.value;
  const simpler = [
    ...without(fields),
    ...fields.flatMap((field, at) => simplerFields(field).map((next) => fields.with(at, next))),
  ];
  return [
    ...(type === "t" ? [] : [{ ...kind.value, type: "t" }]),
    ...simpler.map((next) => ({ ...kind.value, fields: next })),
  ].map((value) => ({ kind: { case: "create", value } }));
};

const withChanges = (proposal: Proposal, changes: readonly Change[]): Proposal => ({
  ...proposal,
  edit: { ...proposal.edit, changes },
});

const simplerEdits = (proposal: Proposal): readonly Proposal[] => {
  const { changes } = proposal.edit;
  return [
    ...without(changes),
    ...changes.flatMap((change, at) =>
      simplerChanges(change).map((simpler) => changes.with(at, simpler)),
    ),
  ].map((next) => withChanges(proposal, next));
};

type Rename = (proposal: Proposal, from: string, to: string) => Proposal;

const renamed = (
  names: (proposal: Proposal) => readonly string[],
  rename: Rename,
  short: readonly string[],
): Pass =>
  choose((ops) => {
    const used = new Set(proposalsOf(ops).flatMap(names));
    const to = short.find((name) => !used.has(name));
    if (to === undefined) return [];
    const long = [...used].filter((name) => !short.includes(name));
    return long.map((from) => () => mapProposals(ops, (proposal) => rename(proposal, from, to)));
  });

const objectIdsOf = ({ edit }: Proposal): readonly string[] =>
  edit.changes.flatMap(({ kind }) => (kind.case === "unknown" ? [] : [kind.value.objectId]));

const renameClient: Rename = (proposal, from, clientId) =>
  proposal.edit.clientId === from
    ? { ...proposal, edit: { ...proposal.edit, clientId } }
    : proposal;

const renameAuthor: Rename = (proposal, from, id) =>
  proposal.author.id === from ? { ...proposal, author: { id } } : proposal;

const renameObject: Rename = (proposal, from, objectId) =>
  withChanges(
    proposal,
    proposal.edit.changes.map((change) => {
      const { kind } = change;
      if (kind.case === "unknown" || kind.value.objectId !== from) return change;
      switch (kind.case) {
        case "create":
          return { ...change, kind: { ...kind, value: { ...kind.value, objectId } } };
        case "setField":
          return { ...change, kind: { ...kind, value: { ...kind.value, objectId } } };
        case "delete":
          return { ...change, kind: { ...kind, value: { ...kind.value, objectId } } };
      }
    }),
  );

const renumbered: Pass = (ops, at) => {
  const used = proposalsOf(ops).flatMap(({ edit, oldestOpenEdit }) => [
    edit.number,
    oldestOpenEdit,
  ]);
  const order = [...new Set(used)].toSorted((a, b) => a - b);
  if (at > 0 || order.every((number, index) => number === index + 1)) return null;
  const small = (number: number): number => order.indexOf(number) + 1;
  return mapProposals(ops, (proposal) => ({
    ...proposal,
    oldestOpenEdit: small(proposal.oldestOpenEdit),
    edit: { ...proposal.edit, number: small(proposal.edit.number) },
  }));
};

const redigested: Pass = (ops, at) => {
  const hex = (digest: Uint8Array): string => Buffer.from(digest).toString("hex");
  const order = [...new Set(proposalsOf(ops).map(({ edit }) => hex(edit.digest)))];
  const small = (digest: Uint8Array): Uint8Array =>
    new Uint8Array(32).with(31, (order.indexOf(hex(digest)) + 1) & 255);
  const isSmall = proposalsOf(ops).every(({ edit }) => hex(small(edit.digest)) === hex(edit.digest));
  if (at > 0 || isSmall) return null;
  return mapProposals(ops, (proposal) => ({
    ...proposal,
    edit: { ...proposal.edit, digest: small(proposal.edit.digest) },
  }));
};

const mapProposals = (
  ops: readonly Op[],
  change: (proposal: Proposal) => Proposal,
): readonly Op[] =>
  ops.map((op) => ("proposals" in op ? { ...op, proposals: op.proposals.map(change) } : op));

const withoutUnknown = (proposal: Proposal): readonly Proposal[] =>
  proposal.unknown !== undefined
    ? [{ author: proposal.author, oldestOpenEdit: proposal.oldestOpenEdit, edit: proposal.edit }]
    : [];

const passes: readonly Pass[] = [
  withoutRun(32),
  withoutRun(8),
  withoutRun(2),
  withoutRun(1),
  eachOp(simplerOps),
  eachProposal(simplerEdits),
  eachProposal(withoutUnknown),
  renamed(({ edit }) => [edit.clientId], renameClient, ["A", "B", "C"]),
  renamed(({ author }) => [author.id], renameAuthor, ["ann", "bot"]),
  renamed(objectIdsOf, renameObject, ["card", "note", "box"]),
  renumbered,
  eachProposal((proposal) =>
    proposal.oldestOpenEdit === 1 ? [] : [{ ...proposal, oldestOpenEdit: 1 }],
  ),
  redigested,
];
