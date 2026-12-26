import { largestName } from "@sanguine.build/core/inside";
import { expect, test } from "vite-plus/test";

import {
  askAllParts,
  askPart,
  comparePart,
  encodeInput,
  readChanges,
  readPage,
  readShown,
  readView,
  send,
} from "../src/core.ts";
import type { Changed, Core, Output } from "../src/core.ts";
import { as } from "../src/fixed-types.ts";
import {
  decodeEntry,
  decodeSnapshotPart,
  DropReason,
  encodeEntry,
  encodeSnapshotPart,
  Fault,
  KeptReason,
  RefusalReason,
  RunEnd,
  usualTime,
} from "../src/messages.ts";
import type {
  Ancestor,
  Answer,
  Author,
  CanvasObject,
  Change,
  CoreInputKind,
  Entry,
  Proposal,
  RunRequest,
  Sender,
  SnapshotPart,
  StoredChange,
  UndoneObject,
  Value,
} from "../src/messages.ts";
import { openModel } from "../src/model.ts";
import { anyPass, onlyTo, under } from "../src/passes.ts";
import type { Right } from "../src/passes.ts";
import { upTo } from "../src/seen.ts";
import { filled } from "../src/story.ts";
import { atTop, drag, keyOf, make, move, placeIn, remove, reorder, zero } from "../src/placing.ts";

const whole = (value: number): Value => ({ kind: { case: "whole", value } });
const digest = (letter: string): Uint8Array => new Uint8Array(32).fill(letter.charCodeAt(0));

const create = (objectId: string, fields: Readonly<Record<string, number>> = {}): Change => ({
  kind: {
    case: "create",
    value: {
      objectId,
      type: "t",
      ...atTop,
      fields: Object.entries(fields).map(([name, value]) => ({ name, value: whole(value) })),
    },
  },
  seenUpTo: 0,
});

const set = (name: string, value: number, objectId = "card"): Change => ({
  kind: { case: "setField", value: { type: "t", objectId, field: { name, value: whole(value) } } },
  seenUpTo: 0,
});

const authorOf = (name: string): Author => {
  const [, id = name, run, personId = ""] = /^(\w+) (\d+)\/(\w+)$/u.exec(name) ?? [];

  return run === undefined ? { id } : { id, agent: { run: Number(run), personId } };
};

const edit = (
  name: string,
  author: string,
  changes: ReadonlyArray<Change>,
  oldest = 1,
): Proposal => ({
  ...anyPass,
  sender: senderOf(authorOf(author)),
  oldestOpenEdit: oldest,
  edit: {
    clientId: name.slice(0, 1),
    number: Number(name.slice(1, -2)),
    digest: digest(name.slice(-1)),
    changes,
    run: authorOf(author).agent?.run ?? 0,
    countsIn: "",
    ...largestName,
  },
});

const ask = (name: string, author: string, kind: RunRequest["kind"]): Proposal => {
  const proposal = edit(name, author, []);

  return { ...proposal, edit: { ...proposal.edit, request: { kind } } };
};

const startOf = (name: string, author: string, about = "Work", plannedObjects = 0): Proposal =>
  ask(name, author, { case: "startRun", value: { name: about, plannedObjects } });

const undoOf = (name: string, author: string, run: number): Proposal =>
  ask(name, author, { case: "undoRun", value: { run } });

const senderOf = ({ id, agent }: Author): Sender =>
  agent ? { id, agent: { personId: agent.personId } } : { id };

const saved = (name: string, position: number): Answer => ({
  clientId: name.slice(0, 1),
  editNumber: Number(name.slice(1)),
  outcome: { case: "saved", value: { position } },
});

const made = (name: string, position: number) => ({
  clientId: name.slice(0, 1),
  editNumber: Number(name.slice(1)),
  position,
});

const forgotten = (name: string): Answer => ({
  clientId: name.slice(0, 1),
  editNumber: Number(name.slice(1)),
  outcome: { case: "forgotten", value: { upTo: 0 } },
});

const refused = (name: string, reason: RefusalReason): Answer => ({
  clientId: name.slice(0, 1),
  editNumber: Number(name.slice(1)),
  outcome: { case: "refused", value: { reason } },
});

const entry = (
  name: string,
  writers: ReadonlyArray<string>,
  changes: ReadonlyArray<StoredChange>,
  savedAt = usualTime,
  oldest = 1,
): Entry => ({
  format: 7,
  writers: writers.map(authorOf),
  savedAt,
  kind: {
    case: "edit",
    value: {
      clientId: name.slice(0, 1),
      number: Number(name.slice(1, -2)),
      digest: digest(name.slice(-1)),
      oldestOpenEdit: oldest,
      changes,
    },
  },
});

const created = (
  fields: Readonly<Record<string, number>> = {},
  objectId = "card",
): StoredChange => ({
  kind: {
    case: "created",
    value: {
      objectId,
      type: "t",
      ...atTop,
      fields: Object.entries(fields).map(([name, value]) => ({ name, value: whole(value) })),
    },
  },
});

const wasSet = (name: string, value: number, old?: readonly [number, number]): StoredChange => ({
  kind: {
    case: "fieldSet",
    value: {
      objectId: "card",
      field: { name, value: whole(value) },
      replaced: old ? whole(old[0]) : { kind: { case: "nothing", value: {} } },
      replacedWriter: old?.[1] ?? 0,
    },
  },
});

const requestEntry = (
  name: string,
  writers: ReadonlyArray<string>,
  kind: Entry["kind"],
  savedAt = usualTime,
): Entry => ({ ...entry(name, writers, [], savedAt), kind });

const lineOf = (objectId: string, rest: Partial<UndoneObject> = {}): UndoneObject => ({
  objectId,
  back: [],
  keptFields: [],
  placeStays: KeptReason.unspecified,
  placeWriter: 0,
  pointStays: KeptReason.unspecified,
  pointWriter: 0,
  objectStays: KeptReason.unspecified,
  objectWriter: 0,
  removed: false,
  ...rest,
});

const deleted = (object: CanvasObject, ancestors: ReadonlyArray<Ancestor> = []): StoredChange => ({
  kind: { case: "deleted", value: { object, ancestors } },
});

const bytesOf = (value: Entry): Uint8Array => {
  const encoded = encodeEntry(value);

  if (encoded.ok) {
    return encoded.bytes;
  }

  throw new Error(encoded.refusal.reason);
};

const step = (core: Core, kind: CoreInputKind) => send(core, encodeInput(kind));

const decideHeld = (
  core: Core,
  heldIds: ReadonlyArray<string>,
  ...proposals: ReadonlyArray<Proposal>
) => step(core, { case: "decide", value: { proposals, savedAt: usualTime, heldIds } });

const decide = (core: Core, ...proposals: ReadonlyArray<Proposal>) =>
  decideHeld(core, [], ...proposals);

const preview = (core: Core, ...proposals: ReadonlyArray<Proposal>) =>
  step(core, { case: "preview", value: { proposals } });

const stored = (core: Core, head: number) => step(core, { case: "stored", value: { head } });

const load = (core: Core, after: number, entries: ReadonlyArray<Uint8Array>) =>
  step(core, { case: "load", value: { after, entries } });

const output = (part: Partial<Output>): Output => ({
  toStore: null,
  answers: [],
  toSend: null,
  known: [],
  changes: null,
  compared: null,
  fault: null,
  ...part,
});

const changed = (part: Partial<Changed>): Changed => ({
  number: 1,
  whole: false,
  objects: [],
  removedIds: [],
  ...part,
});

const cardBy = (by: string, ...fields: ReadonlyArray<readonly [string, number, string]>) => ({
  id: "card",
  type: "t",
  fields: fields.map(([name, value, id]) => ({ name, value: whole(value), writer: authorOf(id) })),
  ...atTop,
  placeWriter: authorOf(by),
  pointWriter: authorOf(by),
});

const byFirst = { ...atTop, placeWriter: 1, pointWriter: 1 } as const;

test("a group with a refusal and a repeat", () => {
  const core = openModel();
  const first = edit("A1/x", "ann", [create("card", { x: 64 })]);
  const third = edit("A2/z", "ann", [create("card")]);

  const entries = [
    entry("A1/x", ["ann"], [created({ x: 64 })]),
    entry("B1/y", ["bot", "ann"], [wasSet("x", 128, [64, 2]), wasSet("z", 1)]),
  ];

  const second = edit("B1/y", "bot", [set("x", 128), set("z", 1)]);
  expect(decide(core, first, second, third, first).output).toEqual(
    output({
      toStore: {
        after: 0,
        entries,
        decided: [made("A1", 1), made("B1", 2), made("A2", 0), made("A1", 0)],
      },
    }),
  );
  expect(decide(core, first).output).toEqual(output({ fault: Fault.batchOpen }));
  expect(stored(core, 1).output).toEqual(output({ fault: Fault.wrongHead }));
  expect(stored(core, 2).output).toEqual(
    output({
      answers: [
        saved("A1", 1),
        saved("B1", 2),
        refused("A2", RefusalReason.objectExists),
        saved("A1", 1),
      ],
      toSend: { after: 0, entries },
    }),
  );
  expect(decide(core, third, edit("A2/q", "ann", [create("card")])).output).toEqual(
    output({
      answers: [
        refused("A2", RefusalReason.objectExists),
        refused("A2", RefusalReason.numberReused),
      ],
    }),
  );
  expect(stored(core, 2).output).toEqual(output({ fault: Fault.noBatch }));
});

test.for([
  ["fits", 107_904, 17],
  ["is 1 too large", 107_905, 16],
] as const)("a group that ends early: the last object %s", ([, last, taken]) => {
  const core = openModel();
  const sizes = [...Array.from({ length: 15 }, () => 262_144), 200_000, last];

  for (const [at, size] of sizes.entries()) {
    decide(core, edit(`A${at + 1}/x`, "ann", [filled(`c${at + 1}`, size)]));
    stored(core, at + 1);
  }

  const deletes = sizes.map((_, at) => edit(`B${at + 1}/x`, "ann", [remove(`c${at + 1}`)]));
  const group = [...deletes, edit("B18/x", "ann", [create("note")])];

  const named = (from: number, to: number) =>
    group.slice(from, to).map((_, at) => made(`B${from + at + 1}`, 18 + from + at));

  expect(decide(core, ...group).output.toStore).toMatchObject({
    after: 17,
    entries: { length: taken },
    decided: named(0, taken),
  });
  expect(readView(core, "decided").clients.map(({ settled }) => settled.length)).toEqual([
    17,
    taken,
  ]);
  expect(stored(core, 17 + taken).output.answers).toEqual(
    named(0, taken).map(({ editNumber, position }) => saved(`B${editNumber}`, position)),
  );
  expect(decide(core, ...group.slice(taken)).output.toStore?.decided).toEqual(named(taken, 18));
});

test.for([
  ["forget", DropReason.forget],
  ["too large", DropReason.tooLarge],
] as const)("a refusal that depended on a dropped entry: %s", ([, reason]) => {
  const core = openModel();
  decide(core, edit("C1/c", "ann", [create("card", { x: 1 })]));
  stored(core, 1);

  const group = [edit("A5/x", "ann", [remove("card")]), edit("B7/y", "bot", [set("x", 2)])];
  const object = cardBy("ann", ["x", 1, "ann"]);
  const byAnn = object.fields.map((field) => ({ ...field, writer: 1 }));
  const removed = { ...object, fields: byAnn, ...byFirst };
  expect(decide(core, ...group).output).toEqual(
    output({
      toStore: {
        after: 1,
        entries: [entry("A5/x", ["ann"], [deleted(removed)])],
        decided: [made("A5", 2), made("B7", 0)],
      },
    }),
  );

  const answers = [refused("A5", RefusalReason.tooLarge), refused("B7", RefusalReason.tooLarge)];

  const isForgotten = reason === DropReason.forget;
  const dropped = step(core, { case: "dropped", value: { head: 2, reason } });
  expect(dropped.output).toEqual(output({ answers: isForgotten ? [] : answers }));

  const { objects, clients } = readView(core, "confirmed");
  expect(objects).toEqual([object]);
  expect(clients.map(({ clientId }) => clientId)).toEqual(isForgotten ? ["C"] : ["A", "B", "C"]);

  if (!isForgotten) {
    expect(decide(core, ...group).output).toEqual(output({ answers }));
  }
});

test("a late copy", () => {
  const core = openModel();
  const first = edit("A1/x", "ann", [create("card")]);
  const one = decide(core, first);
  expect(stored(core, 1).output.answers).toEqual([saved("A1", 1)]);
  const two = decide(core, edit("A2/y", "ann", [set("x", 1)], 2));
  expect(stored(core, 2).output.answers).toEqual([saved("A2", 2)]);
  expect(decide(core, first).output).toEqual(output({ answers: [forgotten("A1")] }));

  const fresh = openModel();
  expect(load(fresh, 0, [...one.entries, ...two.entries]).output).toEqual(output({}));
  expect(decide(fresh, first).output).toEqual(output({ answers: [forgotten("A1")] }));
});

const floorIn = (core: Core) => readView(core, "decided").clients.map(({ floor }) => floor);

test("what moves a floor", () => {
  const core = openModel();
  const createCard = (oldest: number) => edit("A1/a", "ann", [create("card")], oldest);
  const missing = edit("A2/b", "ann", [set("x", 1, "none")], 2);
  const later = edit("A5/c", "ann", [set("x", 1)], 9);

  const store = (proposal: Proposal, position: number) => {
    const { entries } = decide(core, proposal);
    expect(stored(core, position).output.answers).toEqual([
      saved(`A${proposal.edit.number}`, position),
    ]);

    return entries;
  };

  const one = store(createCard(1), 1);
  expect(decide(core, missing).output).toEqual(
    output({ answers: [refused("A2", RefusalReason.objectMissing)] }),
  );
  expect(decide(core, createCard(2)).output).toEqual(output({ answers: [saved("A1", 1)] }));
  expect(floorIn(core)).toEqual([1]);

  decide(core, later);
  expect(floorIn(core)).toEqual([5]);
  const dropped = { head: 2, reason: DropReason.forget };
  expect(step(core, { case: "dropped", value: dropped }).output).toEqual(output({}));
  expect(floorIn(core)).toEqual([1]);

  const two = store(later, 2);
  const [entryOfTwo] = two.map((bytes) => decodeEntry(bytes));
  expect(entryOfTwo).toMatchObject({ value: { kind: { value: { oldestOpenEdit: 5 } } } });
  expect(decide(core, missing).output).toEqual(output({ answers: [forgotten("A2")] }));

  const three = store(edit("A7/d", "ann", [set("x", 2)], 3), 3);
  const [entryOfThree] = three.map((bytes) => decodeEntry(bytes));
  expect(entryOfThree).toMatchObject({ value: { kind: { value: { oldestOpenEdit: 5 } } } });

  const fresh = openModel();
  expect(load(fresh, 0, [...one, ...two, ...three]).output).toEqual(output({}));
  expect(floorIn(fresh)).toEqual([5]);
  expect(decide(fresh, missing).output).toEqual(output({ answers: [forgotten("A2")] }));
  expect(decide(fresh, later).output).toEqual(output({ answers: [saved("A5", 2)] }));

  for (const oldest of [4, 9]) {
    const bad = entry("A8/e", ["ann"], [wasSet("x", 3, [2, 1])], usualTime, oldest);
    expect(load(fresh, 3, [bytesOf(bad)]).output).toEqual(output({ fault: Fault.badEntry }));
  }

  const good = entry("A8/e", ["ann"], [wasSet("x", 3, [2, 1])], usualTime, 5);
  expect(load(fresh, 3, [bytesOf(good)]).output).toEqual(output({}));
});

test("a guess that turns out wrong", () => {
  const core = openModel();
  const guess = edit("A1/x", "ann", [set("x", 64)]);
  expect(preview(core, guess).output).toEqual(output({}));
  expect(readShown(core)).toEqual([]);
  expect(readView(core, "decided").clients).toEqual([]);

  expect(load(core, 0, [bytesOf(entry("B1/y", ["bot"], [created()]))]).output).toEqual(output({}));
  expect(readShown(core)).toEqual([cardBy("bot")]);

  expect(preview(core, guess).output).toEqual(output({}));
  expect(readShown(core)).toEqual([cardBy("bot", ["x", 64, "ann"])]);

  const later = [
    entry("A1/x", ["ann"], [wasSet("x", 64)]),
    entry("B2/z", ["bot", "ann"], [wasSet("x", 9, [64, 2])]),
  ];

  expect(load(core, 1, later.map(bytesOf)).output).toEqual(output({}));
  expect(readShown(core)).toEqual([cardBy("bot", ["x", 9, "bot"])]);
});

test("reading only what changed", () => {
  const core = openModel();

  const entries = [
    bytesOf(entry("C1/a", ["bot"], [created({ x: 1 })])),
    bytesOf(entry("C2/b", ["bot"], [created({}, "note")])),
    bytesOf(entry("A1/x", ["ann", "bot"], [wasSet("x", 5, [1, 2])])),
    bytesOf(entry("B1/y", ["bot"], [deleted({ id: "note", type: "t", fields: [], ...byFirst })])),
  ];

  const first = edit("A1/x", "ann", [set("x", 5)]);
  const second = edit("A2/y", "ann", [create("pin")]);
  const third = edit("A3/z", "ann", [set("x", 1, "note"), set("x", 1, "gone")]);
  const note = { ...cardBy("bot"), id: "note" };
  const pin = { ...cardBy("ann"), id: "pin" };

  load(core, 0, entries.slice(0, 2));

  expect(readChanges(core, 0)).toEqual(
    changed({ number: 1, whole: true, objects: [cardBy("bot", ["x", 1, "bot"]), note] }),
  );
  expect(readChanges(core, 1)).toEqual(changed({ number: 2 }));
  expect(preview(core, first, second, third).output).toEqual(output({}));
  expect(readChanges(core, 2)).toEqual(
    changed({ number: 3, objects: [cardBy("bot", ["x", 5, "ann"]), pin] }),
  );
  expect(load(core, 2, entries.slice(2)).output).toEqual(output({}));
  expect(preview(core, first, second).output).toEqual(output({ known: [saved("A1", 3)] }));
  expect(readChanges(core, 3)).toEqual(
    changed({ number: 4, objects: [cardBy("bot", ["x", 5, "ann"]), pin], removedIds: ["note"] }),
  );
  expect(load(core, 0, []).output).toEqual(output({ fault: Fault.wrongPosition }));
  expect(readChanges(core, 4)).toEqual(changed({ number: 5 }));
  expect(readChanges(core, 4)).toEqual(
    changed({ number: 5, whole: true, objects: [cardBy("bot", ["x", 5, "ann"]), pin] }),
  );
  expect(preview(core).output).toEqual(output({}));
  expect(readChanges(core, 5)).toEqual(changed({ number: 6, removedIds: ["pin"] }));

  const another = openModel();
  load(another, 0, entries);

  expect(readChanges(another, 6)).toEqual(
    changed({ number: 7, whole: true, objects: [cardBy("bot", ["x", 5, "ann"])] }),
  );
});

test("who wrote what", () => {
  const core = openModel();
  let head = 0;

  const save = (savedAt: number, author: string, name: string, ...changes: Array<Change>) =>
    store(savedAt, upTo(edit(name, author, changes), head));

  const start = (savedAt: number, name: string, run: number): void => {
    const [clientId = "", number] = [name.slice(0, 1), Number(name.slice(1, -2))];
    const numbers = { clientId, number, oldestOpenEdit: 1 };
    const about = { ...numbers, digest: digest("s"), name: "Work", plannedObjects: 0 };

    expect(store(savedAt, startOf(name, "bot 0/ann"))).toEqual([
      requestEntry(name, [`bot ${run}/ann`], { case: "runStarted", value: about }, savedAt),
    ]);
  };

  const store = (savedAt: number, proposal: Proposal) => {
    const { output: got } = step(core, {
      case: "decide",
      value: { proposals: [proposal], savedAt, heldIds: [] },
    });

    head += 1;
    stored(core, head);

    return got.toStore?.entries;
  };

  expect(save(100, "ann", "A1/a", create("card", { x: 1, y: 1 }))).toEqual([
    entry("A1/a", ["ann"], [created({ x: 1, y: 1 })], 100),
  ]);
  start(100, "B1/s", 2);
  expect(save(100, "bot 2/ann", "B2/b", set("x", 2))).toEqual([
    entry("B2/b", ["bot 2/ann", "ann"], [wasSet("x", 2, [1, 2])], 100),
  ]);
  start(105, "B3/s", 4);
  expect(save(105, "bot 4/ann", "B4/c", set("x", 3), set("z", 1))).toEqual([
    entry("B4/c", ["bot 4/ann", "bot 2/ann"], [wasSet("x", 3, [2, 2]), wasSet("z", 1)], 105),
  ]);
  expect(readShown(core)).toEqual([
    cardBy("ann", ["x", 3, "bot 4/ann"], ["y", 1, "ann"], ["z", 1, "bot 4/ann"]),
  ]);

  const fields = [
    { name: "x", value: whole(5), writer: 1 },
    { name: "y", value: whole(1), writer: 3 },
    { name: "z", value: whole(1), writer: 2 },
  ];

  const object = { id: "card", type: "t", fields, ...atTop, placeWriter: 3, pointWriter: 3 };

  expect(save(105, "ben", "C1/d", set("x", 4), set("x", 5), remove("card"))).toEqual([
    entry(
      "C1/d",
      ["ben", "bot 4/ann", "ann"],
      [wasSet("x", 4, [3, 2]), wasSet("x", 5, [4, 1]), deleted(object)],
      105,
    ),
  ]);
});

test("a group changes while others work with it", () => {
  const core = openModel();
  let head = 0;

  const save = (name: string, author: string, ...changes: Array<Change>): Output["toStore"] => {
    const { output: got } = decide(core, edit(name, author, changes));
    head += 1;
    stored(core, head);

    return got.toStore;
  };

  const refuse = (name: string, author: string, ...changes: Array<Change>): Output =>
    decide(core, edit(name, author, changes)).output;

  const stores = (...expected: Parameters<typeof entry>) => ({
    after: head - 1,
    entries: [entry(...expected)],
    decided: [made(expected[0].split("/")[0] ?? "", head)],
  });

  const right = { x: 64, y: 0 };
  const farRight = { x: 640, y: 0 };

  expect(
    save("A1/a", "ann", make("q"), make("p", "q"), make("s", "q", { hex: "90" })),
  ).toMatchObject({ after: 0 });

  expect(save("A2/b", "ann", reorder("s", "q", "70"))).toEqual(
    stores(
      "A2/b",
      ["ann"],
      [
        {
          kind: {
            case: "orderSet",
            value: { objectId: "s", order: keyOf("70"), replaced: keyOf("90"), replacedWriter: 1 },
          },
        },
      ],
    ),
  );
  expect(save("B1/c", "bot", drag("s", "q", 64))).toEqual(
    stores(
      "B1/c",
      ["bot", "ann"],
      [
        {
          kind: {
            case: "pointSet",
            value: { objectId: "s", point: right, replaced: zero, replacedWriter: 2 },
          },
        },
      ],
    ),
  );
  expect(readShown(core).at(-1)).toMatchObject({ id: "s", place: placeIn("q", "70") });
  expect(save("A3/d", "ann", move("p", null, "", { hex: "90", point: farRight }))).toEqual(
    stores(
      "A3/d",
      ["ann"],
      [
        {
          kind: {
            case: "moved",
            value: {
              objectId: "p",
              place: placeIn("", "90"),
              point: farRight,
              replacedPlace: placeIn("q"),
              replacedPlaceWriter: 1,
              replacedPoint: zero,
              replacedPointWriter: 1,
            },
          },
        },
      ],
    ),
  );

  const before = readShown(core);

  expect(refuse("B2/e", "bot", remove("p", "q"), remove("s", "q"), remove("q"))).toEqual(
    output({ answers: [refused("B2", RefusalReason.moved)] }),
  );
  expect(readShown(core)).toEqual(before);
  expect(save("B3/f", "bot", remove("s", "q"), remove("q"))).toEqual(
    stores(
      "B3/f",
      ["bot", "ann"],
      [
        deleted(
          {
            id: "s",
            type: "t",
            fields: [],
            place: placeIn("q", "70"),
            placeWriter: 2,
            point: right,
            pointWriter: 1,
          },
          [{ id: "q", point: zero }],
        ),
        deleted({ id: "q", type: "t", fields: [], ...atTop, placeWriter: 2, pointWriter: 2 }),
      ],
    ),
  );
  expect(refuse("A4/g", "ann", make("t", "q"))).toEqual(
    output({ answers: [refused("A4", RefusalReason.parentDeleted)] }),
  );
  expect(refuse("A5/h", "ann", make("r", "p"), move("p", null, "r"))).toEqual(
    output({ answers: [refused("A5", RefusalReason.wouldLoop)] }),
  );
  expect(readShown(core).map(({ id }) => id)).toEqual(["p"]);
});

test("reading and faults", () => {
  const core = openModel();
  const first = bytesOf(entry("A1/a", ["ann"], [created()]));
  load(core, 0, [first]);
  const cutShort = first.slice(0, -1);
  const shown = [cardBy("ann", ["x", 5, "ann"])];
  const faultOf = (kind: CoreInputKind): Output => step(core, kind).output;

  expect(preview(core, edit("A2/x", "ann", [set("x", 5)])).output).toEqual(output({}));
  expect(readShown(core)).toEqual(shown);
  expect(readShown(core)).toEqual(shown);
  expect(faultOf({ case: "read", value: { copy: 9, page: 0 } })).toEqual(
    output({ fault: Fault.unreadable }),
  );
  expect(send(core, new Uint8Array([0xa0, 0x06, 0x01])).output).toEqual(
    output({ fault: Fault.unreadable }),
  );
  expect(faultOf({ case: "dropped", value: { head: 1, reason: 9 } })).toEqual(
    output({ fault: Fault.unreadable }),
  );
  expect(load(core, 0, []).output).toEqual(output({ fault: Fault.wrongPosition }));
  expect(load(core, 0, [cutShort]).output).toEqual(output({ fault: Fault.wrongPosition }));
  expect(load(core, 1, [cutShort]).output).toEqual(output({ fault: Fault.badEntry }));
  const older = { ...entry("A2/b", ["ann"], [wasSet("x", 1)]), format: 2 };
  expect(load(core, 1, [bytesOf(older)]).output).toEqual(output({ fault: Fault.badEntry }));
  expect(readShown(core)).toEqual(shown);
});

const undone = (name: string, position: number): Answer => ({
  clientId: name.slice(0, 1),
  editNumber: Number(name.slice(1)),
  outcome: { case: "undone", value: { position } },
});

test("one click puts a run back", () => {
  const core = openModel();
  const log: Array<Uint8Array> = [];

  const say = (proposal: Proposal) => {
    const decided = decide(core, proposal).output;

    if (!decided.toStore) {
      return decided;
    }

    log.push(...decided.toStore.entries.map(bytesOf));

    return { ...stored(core, log.length).output, toStore: decided.toStore };
  };

  const cards = ["card 1", "card 2", "card 3"];

  for (const [at, id] of cards.entries()) {
    say(edit(`D${at + 1}/d`, "ann", [create(id, { week: 10 })]));
  }

  const numbers = { clientId: "A", number: 1, oldestOpenEdit: 1 };
  const about = { ...numbers, digest: digest("s"), name: "Move by a week" };

  expect(say(startOf("A1/s", "planner 0/ann", "Move by a week", 3))).toMatchObject({
    toStore: {
      entries: [
        requestEntry("A1/s", ["planner 4/ann"], {
          case: "runStarted",
          value: { ...about, plannedObjects: 3 },
        }),
      ],
    },
    answers: [saved("A1", 4)],
  });

  const planned = cards.map((id) => set("week", 11, id));
  const moved = upTo(edit("A2/m", "planner 4/ann", planned), 4);

  expect(say(moved).answers).toEqual([saved("A2", 5)]);
  expect(say(edit("B1/b", "ann", [set("week", 20, "card 3")]))).toMatchObject({
    toStore: {
      entries: [
        {
          writers: ["ann", "planner 4/ann"].map(authorOf),
          kind: {
            value: { changes: [{ kind: { value: { replaced: whole(11), replacedWriter: 2 } } }] },
          },
        },
      ],
    },
  });

  const back = [{ name: "week", value: whole(10), writer: 2 }];
  const keptFields = [{ field: "week", reason: KeptReason.changed, writer: 2 }];
  const click = undoOf("C1/u", "ben", 4);

  expect(say(click)).toMatchObject({
    toStore: {
      entries: [
        requestEntry("C1/u", ["ben", "ann"], {
          case: "undo",
          value: {
            clientId: "C",
            number: 1,
            digest: digest("u"),
            oldestOpenEdit: 1,
            run: 4,
            objects: [
              lineOf("card 1", { back }),
              lineOf("card 2", { back }),
              lineOf("card 3", { keptFields }),
            ],
            returned: [],
          },
        }),
      ],
    },
    answers: [saved("C1", 7)],
  });

  const second = undoOf("B2/v", "ann", 4);
  const late = edit("A3/l", "planner 4/ann", [set("week", 12, "card 1")]);
  expect(say(second)).toEqual(output({ answers: [undone("B2", 7)] }));
  expect(say(late)).toEqual(output({ answers: [refused("A3", RefusalReason.runEnded)] }));
  expect(say(undoOf("A4/w", "planner 4/ann", 4))).toEqual(output({ answers: [undone("A4", 7)] }));

  const next = openModel();
  load(next, 0, log);
  expect(log).toHaveLength(7);
  expect(decide(next, click, second).output).toEqual(
    output({ answers: [saved("C1", 7), undone("B2", 7)] }),
  );
});

test("what comes back", () => {
  const core = openModel();
  let head = 0;

  const after = (...proposals: ReadonlyArray<Proposal>) => {
    for (const proposal of proposals) {
      decide(core, proposal);
      head += 1;
      expect(stored(core, head).output.fault).toBeNull();
    }

    return readShown(core);
  };

  expect(after(edit("A1/a", "ann", [create("card", { x: 0 })]))).toEqual([
    cardBy("ann", ["x", 0, "ann"]),
  ]);
  after(startOf("R1/s", "red 0/ann"), startOf("B1/s", "blue 0/ann"));
  expect(
    after(
      upTo(edit("R2/r", "red 2/ann", [set("x", 1)]), 3),
      upTo(edit("B2/b", "blue 3/ann", [set("x", 2)]), 4),
    ),
  ).toEqual([cardBy("ann", ["x", 2, "blue 3/ann"])]);
  expect(after(undoOf("A2/u", "ann", 3))).toEqual([cardBy("ann", ["x", 1, "red 2/ann"])]);
  expect(after(upTo(edit("R3/r", "red 2/ann", [set("x", 3)]), 6))).toEqual([
    cardBy("ann", ["x", 3, "red 2/ann"]),
  ]);
  expect(after(undoOf("A3/u", "ann", 2))).toEqual([cardBy("ann", ["x", 0, "ann"])]);
});

const saying = (core: Core) => {
  let head = 0;

  return (proposal: Proposal, heldIds: ReadonlyArray<string> = []): number | string => {
    const { output: first } = decideHeld(core, heldIds, proposal);
    const { answers } = first.toStore ? stored(core, head + 1).output : first;
    const outcome = answers[0]?.outcome;

    if (outcome?.case === "saved") {
      head = outcome.value.position;

      return head;
    }

    const reason = outcome?.case === "refused" ? outcome.value.reason : 0;

    return Object.entries(RefusalReason).find(([, number]) => number === reason)?.[0] ?? "";
  };
};

const card = (change: Change) => as("card", change);
const list = (change: Change) => as("list", change);

test("the type of an object", () => {
  const core = openModel();
  const say = saying(core);
  const field = set("x", 1);
  expect(
    say(
      edit("A1/a", "ann", [
        card(create("card")),
        list(create("list")),
        card(make("inside", "list")),
        create("gone"),
      ]),
    ),
  ).toBe(1);
  expect(say(edit("A2/b", "ann", [remove("gone", "")]))).toBe(2);
  expect(say(startOf("R1/s", "bot 0/ann"))).toBe(3);

  expect(say(edit("B1/a", "ben", [list(field)]))).toBe("wrongType");
  expect(say(edit("B2/b", "ben", [as("Card", field)]))).toBe("wrongType");
  expect(say(edit("B3/c", "ben", [list(set("x", 1, "gone"))]))).toBe("objectDeleted");
  expect(say(edit("B4/d", "ben", [list(drag("inside", "", 1))]))).toBe("wrongType");
  expect(say(edit("B5/e", "ben", [list(move("card", "", "gone"))]))).toBe("wrongType");
  expect(say(edit("B6/f", "ben", [card(create("new")), list(field)]))).toBe("wrongType");
  expect(readShown(core).some(({ id }) => id === "new")).toBe(false);
  expect(say(edit("B7/g", "ben", [card(make("new", "card"))]))).toBe(4);
  expect(say(edit("A3/c", "ann", [card(field)]))).toBe(5);
  expect(say(upTo(edit("R2/t", "bot 3/ann", [list(field)]), 4))).toBe("changed");
});

test.for([
  [3, true],
  [3, false],
  [2, false],
] as const)(
  "a person's change while an undo waits survives the undo: x=%i, older edit lands=%s",
  ([x, lands]) => {
    const core = openModel();
    const say = saying(core);
    expect(say(edit("A1/a", "ann", [create("card", { x: 1, y: 1 })]))).toBe(1);
    expect(say(startOf("R1/s", "bot 0/ann"))).toBe(2);
    expect(say(upTo(edit("R2/b", "bot 2/ann", [set("x", 2), set("y", 2)]), 2))).toBe(3);
    const older = edit("A2/o", "ann", [set("y", 5)]);
    const waiting = undoOf("A3/u", "ann", 2);
    expect(say(edit("A4/c", "ann", [set("x", x)]))).toBe(4);

    if (lands) {
      expect(say(older)).toBe(5);
    }

    const entry = decide(core, waiting).output.toStore?.entries[0];

    if (entry?.kind.case !== "undo") {
      throw new Error("the undo must be stored");
    }

    expect(entry.kind.value.objects[0]?.keptFields).toEqual(
      (lands ? ["x", "y"] : ["x"]).map((field) => ({
        field,
        writer: 1,
        reason: KeptReason.changed,
      })),
    );
    expect(stored(core, lands ? 6 : 5).output.fault).toBeNull();
    expect(readShown(core)).toEqual([cardBy("ann", ["x", x, "ann"], ["y", lands ? 5 : 1, "ann"])]);
  },
);

test("an undo in a tree", () => {
  const bot = "bot 2/ann";
  const byBen = 1;
  const { changed, blocked, held, inUse } = KeptReason;

  const [at, away] = [
    { x: 5, y: 1 },
    { x: 7, y: 7 },
  ];

  const canvas = [
    make("q", "", { point: { x: 100, y: 10 } }),
    make("p", "q", { point: at }),
    make("r", "", { hex: "90" }),
  ];

  const toTop = move("p", "q", "", { point: away });

  type Told = readonly [author: string, ...changes: ReadonlyArray<Change>];

  const undo = (told: ReadonlyArray<Told>, heldIds: ReadonlyArray<string> = []) => {
    const core = openModel();
    const say = saying(core);
    say(edit("A1/a", "ann", canvas));
    say(startOf("B1/s", "bot 0/ann"));

    const steps = told.flatMap(([author, ...changes]) => changes.map((one) => ({ author, one })));

    steps.forEach(({ author, one }, index) => {
      const name = `${author === bot ? "B" : "C"}${index + 2}/a`;
      expect(say(upTo(edit(name, author, [one]), index + 2))).toBe(index + 3);
    });

    const [entry] =
      decideHeld(core, heldIds, undoOf("D1/u", "ben", 2)).output.toStore?.entries ?? [];

    if (entry?.kind.case !== "undo") {
      throw new Error("There is no undo.");
    }

    expect(entry.writers.slice(0, 1)).toEqual([authorOf("ben")]);

    const { objects, returned } = entry.kind.value;

    return { writers: entry.writers, objects, returned };
  };

  const three = ["ben", "ann", bot].map(authorOf);
  const homeOf = { place: placeIn("q"), placeWriter: 2, point: at, pointWriter: 2 };

  expect(undo([[bot, toTop, drag("p", "", 9)]])).toEqual({
    writers: three.slice(0, 2),
    objects: [lineOf("p", homeOf)],
    returned: [],
  });

  expect(
    undo([
      [bot, toTop],
      ["ben", drag("p", "", 3)],
    ]),
  ).toEqual({
    writers: [three[0], three[2]],
    objects: [
      lineOf("p", {
        placeStays: blocked,
        placeWriter: 2,
        pointStays: changed,
        pointWriter: byBen,
      }),
    ],
    returned: [],
  });

  const stays = (reason: number) => ({
    writers: [three[0], three[2]],
    objects: [
      lineOf("p", { placeStays: reason, placeWriter: 2, pointStays: reason, pointWriter: 2 }),
    ],
    returned: [],
  });

  expect(undo([[bot, toTop]], ["q"])).toEqual(stays(held));
  expect(
    undo([
      [bot, toTop],
      ["ben", move("q", "", "p")],
    ]),
  ).toEqual(stays(blocked));

  expect(
    undo([
      [bot, remove("p", "q")],
      ["ben", remove("q")],
    ]),
  ).toMatchObject({
    objects: [],
    returned: [
      {
        object: {
          id: "p",
          place: { parentId: "", order: keyOf("90000001") },
          placeWriter: byBen,
          point: { x: 105, y: 11 },
          pointWriter: byBen,
        },
        elsewhere: true,
        clamped: false,
      },
    ],
  });

  const goes = lineOf("n", { removed: true });
  expect(undo([[bot, make("n", "q")]]).objects).toEqual([goes]);

  expect(
    undo([
      [bot, make("n", "q")],
      ["ben", set("x", 1, "n")],
    ]).objects,
  ).toEqual([lineOf("n", { objectStays: inUse, objectWriter: byBen })]);

  expect(
    undo([
      [bot, make("n", "q")],
      ["ben", move("r", "", "n")],
    ]),
  ).toEqual({
    writers: [three[0], three[2]],
    objects: [lineOf("n", { objectStays: inUse, objectWriter: 2 })],
    returned: [],
  });

  expect(undo([[bot, make("n"), move("p", "q", "n")]]).objects).toEqual([
    goes,
    lineOf("p", homeOf),
  ]);
});

test("what an agent has not seen", () => {
  const core = openModel();
  const say = saying(core);
  const bot = "bot 2/ann";
  const cat = "cat 3/ben";

  const by = (name: string, author: string, seen: number, change: Change): number | string =>
    say(upTo(edit(name, author, [change]), seen));

  expect(say(edit("A1/a", "ann", [create("card", { week: 10, title: 0 })]))).toBe(1);
  expect(say(startOf("B1/s", "bot 0/ann"))).toBe(2);
  expect(say(startOf("C1/s", "cat 0/ben"))).toBe(3);
  expect(say(edit("A2/a", "ann", [set("week", 20)]))).toBe(4);
  expect(by("B2/a", bot, 3, set("week", 11))).toBe("changed");
  expect(by("B3/a", bot, 3, set("title", 1))).toBe(5);
  expect(by("B4/a", bot, 3, remove("card"))).toBe("changed");
  expect(by("B5/a", bot, 5, set("week", 21))).toBe(6);
  expect(by("B6/a", bot, 5, set("week", 22))).toBe(7);
  expect(by("C2/a", cat, 5, set("week", 30))).toBe("changed");
  expect(by("B7/a", bot, 7, set("color", 1))).toBe(8);
  expect(say(undoOf("D1/u", "ben", 2))).toBe(9);
  expect(readShown(core)).toEqual([cardBy("ann", ["title", 0, "ann"], ["week", 20, "ann"])]);
  expect(by("C3/a", cat, 8, set("week", 30))).toBe("changed");
  expect(by("C4/a", cat, 8, set("color", 2))).toBe("changed");
  expect(by("C5/a", cat, 8, set("size", 1))).toBe("changed");
  expect(by("C6/a", cat, 9, set("size", 1))).toBe(10);
  expect(by("B8/a", bot, 1, set("week", 1))).toBe("runEnded");
});

test("a hold in the tree", () => {
  const core = openModel();
  const say = saying(core);
  const bot = "bot 2/ben";
  let number = 1;

  const all = [make("q"), make("r"), make("p", "q"), make("s", "q")];

  const by = (seen: number, change: Change, ...held: ReadonlyArray<string>): number | string => {
    number += 1;

    return say(upTo(edit(`B${number}/a`, bot, [change]), seen), held);
  };

  expect(say(edit("A1/a", "ann", all))).toBe(1);
  expect(say(startOf("B1/s", "bot 0/ben"))).toBe(2);
  expect(by(2, drag("p", "q", 1), "p")).toBe("held");
  expect(by(2, drag("q", "", 1), "p")).toBe("held");
  expect(by(2, drag("s", "q", 1), "p")).toBe(3);
  expect(by(3, make("t", "q"), "p")).toBe(4);
  expect(by(4, make("u", "p"), "p")).toBe("held");
  expect(by(4, move("r", "", "q"), "q")).toBe("held");
  expect(by(4, move("s", "q", ""), "q")).toBe("held");

  const moved = edit("A2/m", "ann", [move("r", "", "q")]);
  const late = upTo(edit("B20/l", bot, [set("x", 1, "r")]), 4);
  expect(decideHeld(core, ["q"], moved, late).output.answers).toEqual([]);
  expect(stored(core, 5).output.answers).toEqual([
    saved("A2", 5),
    refused("B20", RefusalReason.held),
  ]);
  expect(by(4, drag("r", "", 1))).toBe("changed");
  expect(by(5, drag("r", "", 1))).toBe("moved");
});

test("what somebody holds", () => {
  const core = openModel();
  const say = saying(core);
  const bot = "bot 2/ann";
  const held = ["card", "gone"];
  const old = (name: string) => upTo(edit(name, bot, [set("week", 11)]), 2);

  expect(say(edit("A1/a", "ann", [create("card", { week: 10, title: 0 })]))).toBe(1);
  expect(say(startOf("B1/s", "bot 0/ann"))).toBe(2);
  expect(say(old("B2/a"), held)).toBe("held");
  expect(say(edit("A2/a", "ann", [set("week", 20)]), held)).toBe(3);
  expect(say(old("B3/a"), held)).toBe("held");
  expect(say(old("B4/a"))).toBe("changed");
  expect(say(upTo(edit("B5/a", bot, [set("week", 21), set("title", 1)]), 3))).toBe(4);
  expect(say(edit("A3/a", "ann", [set("title", 2)]))).toBe(5);
  expect(say(upTo(edit("B6/a", bot, [remove("gone")]), 5), held)).toBe("objectMissing");
  expect(say(upTo(edit("B7/a", bot, [create("card")]), 5), held)).toBe("objectExists");

  const { output } = decideHeld(core, held, undoOf("D1/u", "ben", 2));
  expect(output.toStore?.entries).toEqual([
    requestEntry("D1/u", ["ben", "ann", bot], {
      case: "undo",
      value: {
        clientId: "D",
        number: 1,
        digest: digest("u"),
        oldestOpenEdit: 1,
        run: 2,
        objects: [
          lineOf("card", {
            keptFields: [
              { field: "title", reason: KeptReason.changed, writer: 2 },
              { field: "week", reason: KeptReason.held, writer: 3 },
            ],
          }),
        ],
        returned: [],
      },
    }),
  ]);
  stored(core, 6);
  const now = [cardBy("ann", ["title", 2, "ann"], ["week", 21, bot])];
  expect(readShown(core)).toEqual(now);
  expect(decide(core, undoOf("D2/u", "ben", 2)).output.answers).toEqual([undone("D2", 6)]);
  expect(readShown(core)).toEqual(now);
});

const partOf = (number: number, rest: Partial<SnapshotPart>): SnapshotPart => ({
  lastStops: [],
  accessEnds: [],
  format: 3,
  position: 2,
  number,
  more: number < 2,
  writers: [],
  objects: [],
  deletedIds: [],
  clients: [],
  runs: [],
  forgottenRun: 0,
  ...rest,
});

const objectOf = (id: string, value: Value, position: number) => ({
  writers: [authorOf("ann")],
  objects: [
    {
      id,
      type: "t",
      gonePosition: 0,
      fields: [{ name: "x", value, writer: 1, position }],
      ...{ place: placeIn(""), placeWriter: 1, placePosition: position },
      ...{ point: zero, pointWriter: 1, pointPosition: position },
    },
  ],
});

test("a snapshot while edits go on", () => {
  const core = openModel();
  const long: Value = { kind: { case: "text", value: "x".repeat(4000) } };

  const note: Change = {
    kind: {
      case: "create",
      value: { objectId: "note", type: "t", ...atTop, fields: [{ name: "x", value: long }] },
    },
    seenUpTo: 0,
  };

  const settled = [
    { number: 1, digest: digest("a"), position: 1 },
    { number: 2, digest: digest("b"), position: 2 },
  ];

  const expected = [
    partOf(0, objectOf("card", whole(1), 1)),
    partOf(1, objectOf("note", long, 2)),
    partOf(2, { clients: [{ clientId: "A", floor: 1, saved: settled, lastSavedAt: usualTime }] }),
  ];

  const parts = expected.map((part) => {
    const encoded = encodeSnapshotPart(part);

    if (!encoded.ok) {
      throw new Error(encoded.refusal.reason);
    }

    return encoded.bytes;
  });

  const ask = (number: number) => {
    const reply = askPart(core, number);

    if (reply.tag === "fault") {
      return reply.fault;
    }

    const decoded = decodeSnapshotPart(reply.part);
    expect(decoded).toMatchObject({ ok: true, value: { more: reply.more } });

    return decoded.ok ? decoded.value : null;
  };

  const logged: Array<Uint8Array> = [];

  const save = (proposal: Proposal) => {
    const { toStore } = decide(core, proposal).output;
    logged.push(...(toStore?.entries.map(bytesOf) ?? []));

    if (toStore) {
      stored(core, logged.length);
    }
  };

  save(edit("A1/a", "ann", [create("card", { x: 1 })]));
  save(edit("A2/b", "ann", [note]));
  save(edit("A3/c", "ann", [set("x", 1, "missing")]));
  expect(ask(0)).toEqual(expected[0]);
  save(edit("A4/d", "ann", [set("x", 5), remove("note")]));
  expect(logged).toHaveLength(3);
  expect(ask(1)).toEqual(expected[1]);
  expect(ask(2)).toEqual(expected[2]);
  expect(ask(3)).toBe(Fault.readInterrupted);

  const opened = openModel();

  const give = (number: number) =>
    step(opened, { case: "loadPart", value: { part: parts[number] ?? new Uint8Array() } }).output;

  expect(give(0)).toEqual(output({}));
  expect(readPage(opened, "confirmed", 0)).toEqual({ tag: "fault", fault: Fault.opening });
  expect(give(2)).toEqual(output({ fault: Fault.badPart }));
  expect([give(0), give(1), give(2)]).toEqual([output({}), output({}), output({})]);
  expect(readView(opened, "confirmed").head).toBe(2);
  expect(load(opened, 2, logged.slice(2)).output).toEqual(output({}));
  expect(readShown(opened)).toEqual([cardBy("ann", ["x", 5, "ann"])]);

  const inFirst = readView(core, "confirmed").clients.map((client) => ({
    ...client,
    settled: client.settled.filter(({ number }) => number !== 3),
  }));

  expect(readView(opened, "confirmed")).toEqual({
    ...readView(core, "confirmed"),
    clients: inFirst,
  });

  const upToTwo = openModel();
  load(upToTwo, 0, logged.slice(0, 2));
  expect(parts.map((part) => comparePart(upToTwo, part))).toEqual([
    { equal: true, more: true, fault: null },
    { equal: true, more: true, fault: null },
    { equal: true, more: false, fault: null },
  ]);
  const upToThree = openModel();
  load(upToThree, 0, logged);
  expect(comparePart(upToThree, parts[0] ?? new Uint8Array())).toEqual({
    equal: false,
    more: true,
    fault: null,
  });
});

test("an input between two pages ends the reading", () => {
  const core = openModel();
  const large = "x".repeat(4000);

  const change = (id: string): Change => ({
    kind: {
      case: "create",
      value: {
        objectId: id,
        type: "t",
        ...atTop,
        fields: [{ name: "x", value: { kind: { case: "text", value: large } } }],
      },
    },
    seenUpTo: 0,
  });

  decide(core, edit("A1/x", "ann", ["a", "b", "c", "d"].map(change)));
  stored(core, 1);

  expect(readPage(core, "confirmed", 0)).toMatchObject({
    tag: "page",
    page: { head: 1, more: true },
  });
  expect(readPage(core, "confirmed", 1)).toMatchObject({ tag: "page", page: { head: 1 } });
  readPage(core, "confirmed", 0);
  preview(core);
  expect(readPage(core, "confirmed", 1)).toEqual({ tag: "fault", fault: Fault.readInterrupted });
});

const endOf = (name: string, author: string, run: number, reason: RunEnd): Proposal =>
  ask(name, author, { case: "endRun", value: { run, reason } });

const answerTo = (core: Core, ...proposals: ReadonlyArray<Proposal>) => {
  const { answers, toStore, fault } = decide(core, ...proposals).output;
  const head = toStore ? toStore.after + toStore.entries.length : 0;

  return toStore ? stored(core, head).output.answers : (fault ?? answers);
};

const endAccess = (core: Core, personId: string, endsRuns: boolean) => {
  const requestId = new Uint8Array(16).fill(7);
  const value = { personId, endsRuns, requestId, by: "ann", savedAt: usualTime };
  const { output: first } = step(core, { case: "endAccess", value });
  const head = (first.toStore?.after ?? 0) + 1;

  return { first, second: stored(core, head).output };
};

const only = (...rights: ReadonlyArray<Right>) => ({ can: onlyTo(...rights) });
const from = (passPosition: number) => ({ passPosition });

test("what a pass allows", () => {
  const core = openModel();
  const week = [set("week", 1)];
  const first = edit("A1/a", "ann", [create("card")]);
  const [toBen, toAnn] = ["cat 0/ben", "cat 0/ann"];
  answerTo(core, first);
  answerTo(core, startOf("S1/s", "bot 0/ann"));
  answerTo(core, startOf("S2/s", "cat 0/ben"));

  const cat = (name: string, person: string, position: number) =>
    under(startOf(name, person), from(position));

  const steps: ReadonlyArray<readonly [ReadonlyArray<Proposal>, ReadonlyArray<Answer>]> = [
    [[under(first, only("canView"))], [saved("A1", 1)]],
    [
      [under(edit("B1/b", "ben", week), only("canSuggest"))],
      [refused("B1", RefusalReason.notAllowed)],
    ],
    [
      [under(edit("B1/b", "ben", week), only("canEdit"))],
      [refused("B1", RefusalReason.notAllowed)],
    ],
    [
      [under(edit("B2/b", "ben", week), only("canAdmin"))],
      [refused("B2", RefusalReason.notAllowed)],
    ],
    [
      [under(endOf("B3/b", "ben", 2, RunEnd.finished), only("canView"))],
      [refused("B3", RefusalReason.notAllowed)],
    ],
    [[under(endOf("B4/b", "ben", 2, RunEnd.finished), only("canAdmin"))], [saved("B4", 4)]],
    [[under(endOf("B5/b", "ben", 3, RunEnd.stopped), only("canView"))], [saved("B5", 5)]],
    [
      [under(endOf("B6/b", "ben", 3, RunEnd.stopped), only("canView"))],
      [refused("B6", RefusalReason.runEnded)],
    ],
    [[undoOf("B7/b", "ben", 2)], [saved("B7", 6)]],
    [[under(undoOf("B8/b", "ben", 2), only("canView"))], [refused("B8", RefusalReason.notAllowed)]],
    [[cat("C1/c", toBen, 4)], [refused("C1", RefusalReason.startNeedsNewPass)]],
    [[cat("C2/c", toBen, 5)], [saved("C2", 7)]],
    [[cat("C3/c", toAnn, 4)], [saved("C3", 8)]],
    [[cat("C4/c", "bot 0/ann", 2)], [saved("C4", 9)]],
    [[undoOf("B9/b", "ben", 9)], [saved("B9", 10)]],
    [[cat("C5/c", "bot 0/ann", 9)], [refused("C5", RefusalReason.startNeedsNewPass)]],
    [
      [endOf("D1/b", "ben", 8, RunEnd.stopped), cat("D2/c", toAnn, 10)],
      [saved("D1", 11), refused("D2", RefusalReason.startNeedsNewPass)],
    ],
  ];

  for (const [proposals, answers] of steps) {
    expect(answerTo(core, ...proposals)).toEqual(answers);
  }
});

test("the end of access", () => {
  const core = openModel();
  answerTo(core, edit("A1/a", "ann", [create("card")]));
  answerTo(core, startOf("S1/s", "bot 0/ben"));
  answerTo(core, startOf("S2/s", "cat 0/ben"));
  answerTo(core, startOf("S3/s", "bot 0/ann"));

  const { first, second } = endAccess(core, "ben", true);
  const about = { personId: "ben", requestId: new Uint8Array(16).fill(7), by: "ann" };

  const entryOf = (endsRuns: boolean): Entry => ({
    format: 7,
    writers: [],
    savedAt: usualTime,
    kind: { case: "accessEnded", value: { ...about, endsRuns } },
  });

  const alone = { after: 4, entries: [entryOf(true)] };
  expect(first).toEqual(output({ toStore: { ...alone, decided: [] } }));
  expect(second).toEqual(output({ toSend: alone }));

  const annSets = edit("A2/a", "ann", [set("week", 1)]);
  const benSets = edit("B1/b", "ben", [set("week", 2)]);
  expect(answerTo(core, annSets, under(benSets, from(4)))).toBe(Fault.accessEnded);
  expect(answerTo(core, annSets)).toEqual([saved("A2", 6)]);
  expect(answerTo(core, under(edit("C1/c", "bot 2/ben", [set("week", 3)]), from(5)))).toEqual([
    refused("C1", RefusalReason.runEnded),
  ]);
  expect(answerTo(core, under(benSets, from(5)))).toEqual([saved("B1", 7)]);
  expect(answerTo(core, undoOf("A3/a", "ann", 2))).toEqual([saved("A3", 8)]);
  expect(answerTo(core, under(startOf("C2/c", "bot 0/ben"), from(7)))).toEqual([saved("C2", 9)]);

  expect(endAccess(core, "ben", false).first).toEqual(
    output({ toStore: { after: 9, entries: [entryOf(false)], decided: [] } }),
  );

  const botSets = upTo(edit("C3/c", "bot 9/ben", [set("week", 4)]), 10);
  expect(answerTo(core, under(botSets, from(9)))).toBe(Fault.accessEnded);
  expect(answerTo(core, under(botSets, from(10)))).toEqual([saved("C3", 11)]);
  expect(answerTo(core, upTo(edit("C4/c", "bot 4/ann", [set("week", 5)]), 11))).toEqual([
    saved("C4", 12),
  ]);
  expect(readView(core, "confirmed").accessEnds).toEqual([{ personId: "ben", position: 10 }]);
});

const timesIn = (core: Core): ReadonlyArray<readonly [client: string, time: number]> =>
  askAllParts(core).flatMap((bytes) => {
    const part = decodeSnapshotPart(bytes);

    return part.ok
      ? part.value.clients.map(({ clientId, lastSavedAt }) => [clientId, lastSavedAt] as const)
      : [];
  });

const openedFrom = (parts: ReadonlyArray<Uint8Array>): Core => {
  const core = openModel();

  for (const part of parts) {
    expect(step(core, { case: "loadPart", value: { part } }).output).toEqual(output({}));
  }

  return core;
};

const savedAtTimes = () => {
  const core = openModel();
  const logged: Array<Uint8Array> = [];

  const save = (savedAt: number, proposal: Proposal): void => {
    const value = { proposals: [{ ...anyPass, ...proposal }], savedAt, heldIds: [] };
    const { toStore } = step(core, { case: "decide", value }).output;

    if (toStore) {
      logged.push(...toStore.entries.map(bytesOf));
      stored(core, logged.length);
    }
  };

  const first = edit("A1/a", "ann", [create("card", { x: 1 })]);
  save(1000, first);
  save(2000, edit("A2/b", "ann", [set("x", 2)]));
  save(3000, edit("B1/c", "ben", [set("x", 3)]));
  save(4000, first);
  save(5000, edit("A3/d", "ann", [set("x", 1, "missing")]));
  expect(logged).toHaveLength(3);

  return { core, logged, save };
};

test("the time of the newest saved edit of a client", () => {
  const { core, logged, save } = savedAtTimes();

  const times = [
    ["A", 2000],
    ["B", 3000],
  ];

  expect(timesIn(core)).toEqual(times);

  const opened = openedFrom(askAllParts(core));
  expect(timesIn(opened)).toEqual(times);
  expect(timesIn(openedFrom(askAllParts(opened)))).toEqual(times);

  const replayed = openModel();
  load(replayed, 0, logged);
  expect(timesIn(replayed)).toEqual(times);

  const backup = openModel();
  load(backup, 0, logged.slice(0, 1));
  expect(timesIn(backup)).toEqual([["A", 1000]]);

  save(6000, edit("A4/e", "ann", [set("x", 4)]));
  load(opened, 3, logged.slice(3));
  expect(timesIn(opened)).toEqual([
    ["A", 6000],
    ["B", 3000],
  ]);
});

test("a snapshot with a wrong time opens, and one without a time does not", () => {
  const client = {
    clientId: "A",
    floor: 1,
    saved: [{ number: 1, digest: digest("a"), position: 1 }],
  };

  const encodedAt = (lastSavedAt: number): Uint8Array => {
    const about = { position: 1, more: false, ...objectOf("card", whole(1), 1) };
    const part = encodeSnapshotPart(partOf(0, { ...about, clients: [{ ...client, lastSavedAt }] }));

    if (!part.ok) {
      throw new Error(part.refusal.reason);
    }

    return part.bytes;
  };

  const { logged } = savedAtTimes();
  const core = openModel();
  load(core, 0, logged.slice(0, 1));
  expect(comparePart(core, encodedAt(1000))).toEqual({ equal: true, more: false, fault: null });
  expect(comparePart(core, encodedAt(1001))).toEqual({ equal: false, more: false, fault: null });
  expect(timesIn(openedFrom([encodedAt(1001)]))).toEqual([["A", 1001]]);

  const [one, two] = [encodedAt(1), encodedAt(2)];
  const at = one.findIndex((byte, index) => byte !== two[index]);
  expect([...one.slice(at - 1, at + 1)]).toEqual([4 * 8, 1]);
  const part = one.with(at, 0);
  expect(step(openModel(), { case: "loadPart", value: { part } }).output).toEqual(
    output({ fault: Fault.badPart }),
  );
});
