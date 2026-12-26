import { valueSize } from "./document.ts";
import { signatureOf } from "./failure.ts";
import type { Failure } from "./failure.ts";
import type { Change, Edit, Field, From, Place, Point, Proposal, Value } from "./messages.ts";
import { openModel } from "./model.ts";
import { entriesOf, Run } from "./run.ts";
import type { Op } from "./run.ts";
import { same, sortedIds, valueOf } from "./values.ts";
import { keyOf, zero } from "./placing.ts";
import { anyPass, under } from "./passes.ts";

export interface Shrunk {
  /** The shortest sequence that still fails in the same way. */
  readonly ops: ReadonlyArray<Op>;
  readonly failure: Failure;
  /** The first error of the shrinker itself. The sequence is good, but it can be longer. */
  readonly trouble: Error | null;
}

export type Check = (ops: ReadonlyArray<Op>) => Promise<Failure | null>;

/** Removes and simplifies as long as the failure keeps its signature. */
export const shrink = async (
  ops: ReadonlyArray<Op>,
  first: Failure,
  check: Check,
  {
    work = 1_500_000,
    passes = allPasses,
    signature = signatureOf,
  }: {
    work?: number;
    passes?: ReadonlyArray<Pass>;
    signature?: (failure: Failure) => string;
  } = {},
): Promise<Shrunk> => {
  const wanted = signature(first);
  let best = { ops: ops.slice(0, first.step + 1), failure: first };
  let trouble: Error | null = null;
  let left = work;

  const next = async (pass: Pass, at: number): Promise<"end" | "same" | "shorter"> => {
    try {
      const wantedOps = pass(best.ops, at);

      if (!wantedOps) {
        return "end";
      }

      const candidate = withSameRuns(best.ops, wantedOps);
      left -= workOf(candidate);
      const failure = await check(candidate);

      if (!failure || signature(failure) !== wanted) {
        return "same";
      }

      best = { ops: candidate.slice(0, failure.step + 1), failure };

      return "shorter";
    } catch (error) {
      trouble ??= error instanceof Error ? error : new Error(String(error));
      left -= 50;

      return "same";
    }
  };

  let isImproved = true;

  while (isImproved && left > 0) {
    isImproved = false;

    for (const pass of passes) {
      let at = 0;

      while (left > 0) {
        const result = await next(pass, at);

        if (result === "end") {
          break;
        }

        isImproved ||= result === "shorter";
        at += result === "shorter" ? 0 : 1;
      }
    }
  }

  return { ...best, trouble };
};

const workOf = (ops: ReadonlyArray<Op>): number => {
  let held = 0;
  let total = 50;

  for (const op of ops) {
    if ("proposals" in op) {
      held += op.proposals.reduce((sum, { edit }) => sum + 1 + sizeOf(edit.changes) / 500, 0);
    }

    held += op.tag === "log" ? op.count : 0;

    total += held;
  }

  return total;
};

const sizeOf = (changes: ReadonlyArray<Change>): number =>
  changes
    .flatMap(fieldsOf)
    .reduce((sum, { value }) => sum + valueSize(value), 100 * changes.length);

const fieldsOf = ({ kind }: Change): ReadonlyArray<Field> => {
  if (kind.case === "create") {
    return kind.value.fields;
  }

  return kind.case === "setField" ? [kind.value.field] : [];
};

export type Pass = (ops: ReadonlyArray<Op>, at: number) => ReadonlyArray<Op> | null;

const without = <T>(list: ReadonlyArray<T>): ReadonlyArray<ReadonlyArray<T>> => {
  const half = list.length >> 1;
  const halves = list.length > 3 ? [list.slice(half), list.slice(0, half)] : [];

  return [...halves, ...list.map((_, at) => list.toSpliced(at, 1))];
};

const withoutRun =
  (size: number): Pass =>
  (ops, at) =>
    at * size < ops.length ? [...ops.slice(0, at * size), ...ops.slice((at + 1) * size)] : null;

const choose =
  (candidates: (ops: ReadonlyArray<Op>) => ReadonlyArray<() => ReadonlyArray<Op>>): Pass =>
  (ops, at) =>
    candidates(ops)[at]?.() ?? null;

const eachOp = (simpler: (op: Op) => ReadonlyArray<Op>): Pass =>
  choose((ops) =>
    ops.flatMap((op, at) => simpler(op).map((candidate) => () => ops.with(at, candidate))),
  );

const eachProposal = (simpler: (proposal: Proposal) => ReadonlyArray<Proposal>): Pass =>
  eachOp((op) => {
    if (!("proposals" in op)) {
      return [];
    }

    return op.proposals.flatMap((proposal, at) =>
      simpler(proposal).map((candidate) => ({
        ...op,
        proposals: op.proposals.with(at, candidate),
      })),
    );
  });

const proposalsOf = (ops: ReadonlyArray<Op>): ReadonlyArray<Proposal> =>
  ops.flatMap((op) => ("proposals" in op ? op.proposals : []));

type Group = Extract<Op, { tag: "decide" | "load" }>;

const simplerGroups = ({ savedAt, heldIds = [], ...op }: Group): ReadonlyArray<Op> => [
  ...(savedAt === undefined ? [] : [{ ...op, heldIds }]),
  ...without(heldIds).map((fewer) => ({ ...op, savedAt, heldIds: fewer })),
];

const simplerOps = (op: Op): ReadonlyArray<Op> => {
  switch (op.tag) {
    case "decide":
      return [
        ...simplerGroups(op),
        ...without(op.proposals).map((proposals) => ({ ...op, proposals })),
      ];
    case "preview":
      return without(op.proposals).map((proposals) => ({ ...op, proposals }));
    case "load": {
      const fewer = without(op.proposals).map((proposals) => ({ ...op, proposals }));

      return [
        ...(op.damage === "none" ? [] : [{ ...op, damage: "none" as const }]),
        ...(op.afterOff === 0 ? [] : [{ ...op, afterOff: 0 }]),
        ...simplerGroups(op),
        ...fewer,
      ];
    }

    case "forgetClients":
      return [];
    case "endAccess": {
      const { personId, endsRuns } = op;

      return [
        ...(op.savedAt === undefined && op.by === undefined
          ? []
          : [{ tag: op.tag, personId, endsRuns }]),
        ...(endsRuns ? [{ ...op, endsRuns: false }] : []),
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
    case "log":
      return op.count === 1 ? [] : [{ ...op, count: op.count >> 1 }];
    case "changes":
      return [
        ...(op.isLost ? [{ ...op, isLost: false }] : []),
        ...(op.after === "own" ? [] : [{ ...op, after: "own" as const }]),
      ];
    case "open": {
      const { cut, ...whole } = op;

      return [
        ...(cut ? [whole] : []),
        ...(op.misfit === "none" ? [] : [{ ...op, misfit: "none" as const }]),
        ...(op.after === 0 ? [] : [{ ...op, after: 0 }]),
        ...(op.landed ? [{ ...op, landed: false }] : []),
      ];
    }

    case "check":
      return [
        ...(op.wrong.tag === "nothing" ? [] : [{ ...op, wrong: { tag: "nothing" as const } }]),
        ...(op.by === "itself" ? [] : [{ ...op, by: "itself" as const }]),
      ];
    case "strange":
    case "read":
    case "ends":
    case "part":
    case "late_part":
      return [];
    case "interrupt":
      return [op.by];
  }
};

const one: Value = valueOf({ case: "whole", value: 1 });
const two: Value = valueOf({ case: "whole", value: 2 });

const simplerValues = ({ kind }: Value): ReadonlyArray<Value> => {
  switch (kind.case) {
    case "nothing":
    case "unknown":
      return [];
    case "whole":
      if (kind.value === 1) {
        return [];
      }

      return kind.value === 2 ? [one] : [one, two];
    case "flag":
      return [one];
    case "text": {
      const points = Array.from(kind.value);
      const middle = points.length >> 1;

      const halves = [points.slice(0, middle), points.slice(middle)].flatMap((half) =>
        half.length === 0 || half.length === points.length
          ? []
          : [valueOf({ case: "text", value: half.join("") })],
      );

      return [one, ...halves];
    }

    case "data": {
      const half = kind.value.slice(0, kind.value.length >> 1);

      return half.length === 0 ? [one] : [one, valueOf({ case: "data", value: half })];
    }
  }
};

const simplerFields = (field: Field): ReadonlyArray<Field> => [
  ...(field.name === "x" ? [] : [{ ...field, name: "x" }]),
  ...simplerValues(field.value).map((value) => ({ ...field, value })),
];

const simplerPoints = ({ x, y }: Point): ReadonlyArray<Point> => {
  const candidates = [zero, { x: 1, y: 0 }, { x: 0, y: 1 }];
  const size = Math.abs(x) + Math.abs(y);

  return candidates.filter((next) => next.x + next.y < size);
};

const simplerKeys = (order: Uint8Array): ReadonlyArray<Uint8Array> => {
  const [first = 0, ...rest] = order;
  const candidates = [keyOf("80"), keyOf("81")];

  return rest.length > 0
    ? candidates
    : candidates.filter(([byte = 0]) => first < 128 || byte < first);
};

const simplerPlaces = (place: Place): ReadonlyArray<Place> => [
  ...(place.parentId === "" ? [] : [{ ...place, parentId: "" }]),
  ...simplerKeys(place.order).map((order) => ({ ...place, order })),
];

const simplerChanges = ({ kind, ...rest }: Change): ReadonlyArray<Change> => {
  if (kind.case === "setField") {
    return simplerFields(kind.value.field).map((field) => ({
      kind: { case: "setField", value: { ...kind.value, field } },
      ...rest,
    }));
  }

  if (kind.case === "setPoint") {
    return simplerPoints(kind.value.point).map((point) => ({
      kind: { case: "setPoint", value: { ...kind.value, point } },
      ...rest,
    }));
  }

  if (kind.case === "setOrder") {
    return simplerKeys(kind.value.order).map((order) => ({
      kind: { case: "setOrder", value: { ...kind.value, order } },
      ...rest,
    }));
  }

  if (kind.case === "move") {
    return [
      ...simplerPlaces(kind.value.place).map((place) => ({ ...kind.value, place })),
      ...simplerPoints(kind.value.point).map((point) => ({ ...kind.value, point })),
    ].map((value) => ({ kind: { case: "move", value }, ...rest }));
  }

  if (kind.case !== "create") {
    return [];
  }

  const { type, place, point, fields } = kind.value;

  const simpler = [
    ...without(fields),
    ...fields.flatMap((field, at) => simplerFields(field).map((next) => fields.with(at, next))),
  ];

  return [
    ...(type === "t" ? [] : [{ ...kind.value, type: "t" }]),
    ...simplerPlaces(place).map((next) => ({ ...kind.value, place: next })),
    ...simplerPoints(point).map((next) => ({ ...kind.value, point: next })),
    ...simpler.map((next) => ({ ...kind.value, fields: next })),
  ].map((value) => ({ kind: { case: "create", value }, ...rest }));
};

const withChanges = (proposal: Proposal, changes: ReadonlyArray<Change>): Proposal => ({
  ...proposal,
  edit: { ...proposal.edit, changes },
});

const simplerEdits = (proposal: Proposal): ReadonlyArray<Proposal> => {
  const { changes } = proposal.edit;

  return [
    ...without(changes),
    ...changes.flatMap((change, at) =>
      simplerChanges(change).map((simpler) => changes.with(at, simpler)),
    ),
  ].map((next) => withChanges(proposal, next));
};

type Rename = (proposal: Proposal, from: string, to: string) => Proposal;

type RenameHeld = (op: Op, from: string, to: string) => Op;

const renamed = (
  names: (proposal: Proposal) => ReadonlyArray<string>,
  rename: Rename,
  short: ReadonlyArray<string>,
  renameHeld: RenameHeld = (op) => op,
): Pass =>
  choose((ops) => {
    const used = new Set(proposalsOf(ops).flatMap(names));
    const to = short.find((name) => !used.has(name));

    if (to === undefined) {
      return [];
    }

    const long = [...used].filter((name) => !short.includes(name));

    return long.map((from) => () => {
      const next = mapProposals(ops, (proposal) => rename(proposal, from, to));

      return next.map((op) => renameHeld(op, from, to));
    });
  });

const objectIdsOf = ({ edit }: Proposal): ReadonlyArray<string> =>
  edit.changes.flatMap(({ kind }) => {
    if (kind.case === "unknown") {
      return [];
    }

    const { objectId } = kind.value;
    const place = "place" in kind.value ? kind.value.place.parentId : "";
    const seen = "from" in kind.value ? (kind.value.from?.parentId ?? "") : "";

    return [objectId, place, seen].filter((id) => id !== "");
  });

const renameClient: Rename = (proposal, from, clientId) =>
  proposal.edit.clientId === from
    ? { ...proposal, edit: { ...proposal.edit, clientId } }
    : proposal;

const renameAuthor: Rename = (proposal, from, id) =>
  proposal.sender.id === from ? { ...proposal, sender: { ...proposal.sender, id } } : proposal;

const renameIn = (change: Change, from: string, objectId: string): Change => {
  const { kind } = change;

  if (kind.case === "unknown") {
    return change;
  }

  const named = (id: string): string => (id === from ? objectId : id);
  const id = { objectId: named(kind.value.objectId) };
  const seenIn = (seen: From): From => ({ ...seen, parentId: named(seen.parentId) });
  const placed = (place: Place): Place => ({ ...place, parentId: named(place.parentId) });

  switch (kind.case) {
    case "create": {
      const place = placed(kind.value.place);

      return { ...change, kind: { ...kind, value: { ...kind.value, ...id, place } } };
    }

    case "setField":
      return { ...change, kind: { ...kind, value: { ...kind.value, ...id } } };
    case "setPoint": {
      const seen = seenIn(kind.value.from);

      return { ...change, kind: { ...kind, value: { ...kind.value, ...id, from: seen } } };
    }

    case "setOrder": {
      const seen = seenIn(kind.value.from);

      return { ...change, kind: { ...kind, value: { ...kind.value, ...id, from: seen } } };
    }

    case "move": {
      const place = placed(kind.value.place);
      const seen = kind.value.from && { from: seenIn(kind.value.from) };

      return { ...change, kind: { ...kind, value: { ...kind.value, ...id, place, ...seen } } };
    }

    case "delete": {
      const seen = seenIn(kind.value.from);

      return { ...change, kind: { ...kind, value: { ...kind.value, ...id, from: seen } } };
    }
  }
};

const renameObject: Rename = (proposal, from, to) =>
  withChanges(
    proposal,
    proposal.edit.changes.map((change) => renameIn(change, from, to)),
  );

const renameHeldId: RenameHeld = (op, from, to) =>
  "heldIds" in op && op.heldIds.includes(from)
    ? { ...op, heldIds: sortedIds(op.heldIds.map((id) => (id === from ? to : id))) }
    : op;

const renumbered: Pass = (ops, at) => {
  const used = proposalsOf(ops).flatMap(({ edit, oldestOpenEdit }) =>
    oldestOpenEdit === 1 ? [edit.number] : [edit.number, oldestOpenEdit],
  );

  const order = [...new Set(used)].toSorted((a, b) => a - b);

  if (at > 0 || order.every((number, index) => number === index + 1)) {
    return null;
  }

  const small = (number: number): number => order.indexOf(number) + 1;

  return mapProposals(ops, (proposal) => ({
    ...proposal,
    oldestOpenEdit: proposal.oldestOpenEdit === 1 ? 1 : small(proposal.oldestOpenEdit),
    edit: { ...proposal.edit, number: small(proposal.edit.number) },
  }));
};

const hex = (digest: Uint8Array): string => Buffer.from(digest).toString("hex");

const redigested: Pass = (ops, at) => {
  const order = [...new Set(proposalsOf(ops).map(({ edit }) => hex(edit.digest)))];

  const small = (digest: Uint8Array): Uint8Array =>
    new Uint8Array(32).with(31, (order.indexOf(hex(digest)) + 1) & 255);

  const isSmall = proposalsOf(ops).every(
    ({ edit }) => hex(small(edit.digest)) === hex(edit.digest),
  );

  if (at > 0 || isSmall) {
    return null;
  }

  return mapProposals(ops, (proposal) => ({
    ...proposal,
    edit: { ...proposal.edit, digest: small(proposal.edit.digest) },
  }));
};

const mapProposals = (
  ops: ReadonlyArray<Op>,
  change: (proposal: Proposal) => Proposal,
): ReadonlyArray<Op> =>
  ops.map((op) => ("proposals" in op ? { ...op, proposals: op.proposals.map(change) } : op));

const runsIn = ({ run, request }: Edit): ReadonlyArray<number> => {
  const kind = request?.kind;
  const target = kind?.case === "endRun" || kind?.case === "undoRun" ? [kind.value.run] : [];

  return [run, ...target].filter((number) => number !== 0);
};

const startsIn = (ops: ReadonlyArray<Op>): ReadonlyMap<number, string> => {
  const run = new Run(openModel());
  const starts = new Map<number, string>();

  for (const op of ops) {
    const { fresh, inputs } = run.plan(op, openModel());

    if (fresh) {
      run.restart(openModel());
    }

    for (const sent of inputs) {
      const from = run.log.length;
      const { fault } = run.send(sent).output;

      if (fault !== null) {
        continue;
      }

      const next = [...run.log.slice(from), ...run.open];

      for (const [at, { kind }] of entriesOf(next).entries()) {
        if (kind.case === "runStarted") {
          const start = JSON.stringify([kind.value.clientId, kind.value.number]);
          starts.set(from + at + 1, start);
        }
      }
    }
  }

  return starts;
};

const moveRuns = (edit: Edit, to: (run: number) => number): Edit => {
  const { request } = edit;
  const next = { ...edit, run: to(edit.run) };

  if (request?.kind.case === "endRun") {
    const value = { ...request.kind.value, run: to(request.kind.value.run) };

    return { ...next, request: { ...request, kind: { case: "endRun", value } } };
  }

  if (request?.kind.case === "undoRun") {
    const value = { ...request.kind.value, run: to(request.kind.value.run) };

    return { ...next, request: { ...request, kind: { case: "undoRun", value } } };
  }

  return next;
};

const withSameRuns = (before: ReadonlyArray<Op>, after: ReadonlyArray<Op>): ReadonlyArray<Op> => {
  if (!proposalsOf(after).some(({ edit }) => runsIn(edit).length > 0)) {
    return after;
  }

  const old = startsIn(before);
  const places = new Map([...startsIn(after)].map(([place, start]) => [start, place]));
  const to = (run: number): number => places.get(old.get(run) ?? "") ?? run;

  return mapProposals(after, (proposal) => ({ ...proposal, edit: moveRuns(proposal.edit, to) }));
};

const byHand = ({ sender, edit, ...rest }: Proposal): ReadonlyArray<Proposal> =>
  sender.agent && edit.request?.kind.case !== "startRun"
    ? [{ ...rest, sender: { id: sender.id }, edit: { ...edit, run: 0 } }]
    : [];

const simplerRequests = (proposal: Proposal): ReadonlyArray<Proposal> => {
  const { request, ...edit } = proposal.edit;

  if (!request) {
    return [];
  }

  const { kind } = request;

  const isSimple =
    kind.case !== "startRun" || (kind.value.name === "a" && !kind.value.plannedObjects);

  const simple = { kind: { case: "startRun", value: { name: "a", plannedObjects: 0 } } } as const;

  return [
    ...(edit.changes.length > 0 ? [{ ...proposal, edit }] : []),
    ...(isSimple ? [] : [{ ...proposal, edit: { ...edit, request: simple } }]),
  ];
};

const withoutQuestions: Pass = (ops, at) => {
  const inputs = ops.filter(({ tag }) => tag !== "changes");

  return at > 0 || inputs.length === ops.length ? null : inputs;
};

const allPasses: ReadonlyArray<Pass> = [
  withoutQuestions,
  withoutRun(32),
  withoutRun(8),
  withoutRun(2),
  withoutRun(1),
  eachOp(simplerOps),
  eachProposal(simplerEdits),
  renamed(({ edit }) => [edit.clientId], renameClient, ["A", "B", "C"]),
  renamed(({ sender }) => [sender.id], renameAuthor, ["ann", "bot"]),
  renamed(objectIdsOf, renameObject, ["card", "note", "box"], renameHeldId),
  renumbered,
  eachProposal((proposal) =>
    same(under(proposal, anyPass), proposal) ? [] : [under(proposal, anyPass)],
  ),
  eachProposal(byHand),
  eachProposal(simplerRequests),
  eachProposal((proposal) =>
    proposal.oldestOpenEdit === 1 ? [] : [{ ...proposal, oldestOpenEdit: 1 }],
  ),
  eachProposal(({ sender, edit, ...rest }) =>
    sender.agent || edit.countsIn === ""
      ? []
      : [{ ...rest, sender, edit: { ...edit, countsIn: "" } }],
  ),
  redigested,
];
