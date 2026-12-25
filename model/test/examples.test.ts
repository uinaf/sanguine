import { expect, test } from "vite-plus/test";

import { encodeInput, readChanges, readPage, readShown, readView, send } from "../src/core.ts";
import type { Changed, Core, Output } from "../src/core.ts";
import { DropReason, encodeEntry, Fault, RefusalReason, usualTime } from "../src/messages.ts";
import type {
  Ancestor,
  Answer,
  Author,
  CanvasObject,
  Change,
  CoreInputKind,
  Entry,
  Proposal,
  StoredChange,
  Value,
} from "../src/messages.ts";
import { openModel } from "../src/model.ts";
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
});

const set = (name: string, value: number, objectId = "card"): Change => ({
  kind: { case: "setField", value: { objectId, field: { name, value: whole(value) } } },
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
  author: authorOf(author),
  oldestOpenEdit: oldest,
  edit: {
    clientId: name.slice(0, 1),
    number: Number(name.slice(1, -2)),
    digest: digest(name.slice(-1)),
    changes,
  },
});

const saved = (name: string, position: number): Answer => ({
  clientId: name.slice(0, 1),
  editNumber: Number(name.slice(1)),
  outcome: { case: "saved", value: { position } },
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
): Entry => ({
  format: 3,
  writers: writers.map(authorOf),
  savedAt,
  kind: {
    case: "edit",
    value: {
      clientId: name.slice(0, 1),
      number: Number(name.slice(1, -2)),
      digest: digest(name.slice(-1)),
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

const decide = (core: Core, ...proposals: ReadonlyArray<Proposal>) =>
  step(core, { case: "decide", value: { proposals, savedAt: usualTime } });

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
    output({ toStore: { after: 0, entries } }),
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
  ["forget", DropReason.forget],
  ["unavailable", DropReason.unavailable],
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
      },
    }),
  );

  const answers = [
    refused("A5", RefusalReason.unavailable),
    refused("B7", RefusalReason.unavailable),
  ];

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
  expect(decide(core, first).output).toEqual(
    output({
      answers: [{ clientId: "A", editNumber: 1, outcome: { case: "forgotten", value: {} } }],
    }),
  );

  const fresh = openModel();
  expect(load(fresh, 0, [...one.entries, ...two.entries]).output).toEqual(output({}));
  expect(decide(fresh, first).output).toEqual(output({ answers: [saved("A1", 1)] }));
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

  const save = (savedAt: number, author: string, name: string, ...changes: Array<Change>) => {
    const proposal = edit(name, author, changes);

    const { output: got } = step(core, {
      case: "decide",
      value: { proposals: [proposal], savedAt },
    });

    head += 1;
    stored(core, head);

    return got.toStore?.entries;
  };

  expect(save(100, "ann", "A1/a", create("card", { x: 1, y: 1 }))).toEqual([
    entry("A1/a", ["ann"], [created({ x: 1, y: 1 })], 100),
  ]);
  expect(save(100, "bot 7/ann", "B1/b", set("x", 2))).toEqual([
    entry("B1/b", ["bot 7/ann", "ann"], [wasSet("x", 2, [1, 2])], 100),
  ]);
  expect(save(105, "bot 8/ann", "B2/c", set("x", 3), set("z", 1))).toEqual([
    entry("B2/c", ["bot 8/ann", "bot 7/ann"], [wasSet("x", 3, [2, 2]), wasSet("z", 1)], 105),
  ]);
  expect(readShown(core)).toEqual([
    cardBy("ann", ["x", 3, "bot 8/ann"], ["y", 1, "ann"], ["z", 1, "bot 8/ann"]),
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
      ["ben", "bot 8/ann", "ann"],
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
