import { expect, test } from "vite-plus/test";

import { encodeInput, readPage, readShown, readView, send } from "../src/core.ts";
import type { Core, Output } from "../src/core.ts";
import { DropReason, encodeEntry, Fault, RefusalReason } from "../src/messages.ts";
import type {
  Answer,
  Change,
  CoreInputKind,
  Entry,
  Proposal,
  StoredChange,
  Value,
} from "../src/messages.ts";
import { openModel } from "../src/model.ts";
import { openCore } from "./fixture-core.ts";

const whole = (value: number): Value => ({ kind: { case: "whole", value } });
const digest = (letter: string): Uint8Array => new Uint8Array(32).fill(letter.charCodeAt(0));

const create = (objectId: string, fields: Readonly<Record<string, number>> = {}): Change => ({
  kind: {
    case: "create",
    value: {
      objectId,
      type: "t",
      fields: Object.entries(fields).map(([name, value]) => ({ name, value: whole(value) })),
    },
  },
});

const set = (name: string, value: number): Change => ({
  kind: { case: "setField", value: { objectId: "card", field: { name, value: whole(value) } } },
});

const remove: Change = { kind: { case: "delete", value: { objectId: "card" } } };

const edit = (
  name: string,
  author: string,
  changes: ReadonlyArray<Change>,
  oldest = 1,
): Proposal => ({
  author: { id: author },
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

const entry = (name: string, author: string, changes: ReadonlyArray<StoredChange>): Entry => ({
  format: 1,
  author: { id: author },
  clientId: name.slice(0, 1),
  editNumber: Number(name.slice(1, -2)),
  digest: digest(name.slice(-1)),
  changes,
});

const created = (fields: Readonly<Record<string, number>> = {}): StoredChange => ({
  kind: {
    case: "created",
    value: {
      objectId: "card",
      type: "t",
      fields: Object.entries(fields).map(([name, value]) => ({ name, value: whole(value) })),
    },
  },
});

const wasSet = (name: string, value: number, old?: readonly [number, string]): StoredChange => ({
  kind: {
    case: "fieldSet",
    value: {
      objectId: "card",
      field: { name, value: whole(value) },
      replaced: old ? whole(old[0]) : { kind: { case: "nothing", value: {} } },
      ...(old && { replacedWriter: { id: old[1] } }),
    },
  },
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
  step(core, { case: "decide", value: { proposals } });

const preview = (core: Core, ...proposals: ReadonlyArray<Proposal>) =>
  step(core, { case: "preview", value: { proposals } });

const stored = (core: Core, head: number) => step(core, { case: "stored", value: { head } });

const load = (core: Core, after: number, entries: ReadonlyArray<Uint8Array>) =>
  step(core, { case: "load", value: { after, entries } });

const output = (part: Partial<Output>): Output => ({
  toStore: null,
  answers: [],
  toSend: null,
  fault: null,
  ...part,
});

const card = (...fields: ReadonlyArray<readonly [string, number, string]>) => ({
  id: "card",
  type: "t",
  fields: fields.map(([name, value, id]) => ({ name, value: whole(value), writer: { id } })),
});

test.for([
  ["model", openModel],
  ["fixture", () => openCore()],
] as const)("a group with a refusal and a repeat: %s", ([, open]) => {
  const core = open();
  const first = edit("A1/x", "ann", [create("card", { x: 64 })]);
  const third = edit("A2/z", "ann", [create("card")]);

  const entries = [
    entry("A1/x", "ann", [created({ x: 64 })]),
    entry("B1/y", "bot", [wasSet("x", 128, [64, "ann"]), wasSet("z", 1)]),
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
  ["model, forget", openModel, DropReason.forget],
  ["model, unavailable", openModel, DropReason.unavailable],
  ["fixture, forget", () => openCore(), DropReason.forget],
  ["fixture, unavailable", () => openCore(), DropReason.unavailable],
] as const)("a refusal that depended on a dropped entry: %s", ([, open, reason]) => {
  const core = open();
  decide(core, edit("C1/c", "ann", [create("card", { x: 1 })]));
  stored(core, 1);

  const group = [edit("A5/x", "ann", [remove]), edit("B7/y", "bot", [set("x", 2)])];
  const object = card(["x", 1, "ann"]);
  expect(decide(core, ...group).output).toEqual(
    output({
      toStore: {
        after: 1,
        entries: [entry("A5/x", "ann", [{ kind: { case: "deleted", value: { object } } }])],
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

test.for([
  ["model", openModel],
  ["fixture", () => openCore()],
] as const)("a late copy: %s", ([, open]) => {
  const core = open();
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

  const fresh = open();
  expect(load(fresh, 0, [...one.entries, ...two.entries]).output).toEqual(output({}));
  expect(decide(fresh, first).output).toEqual(output({ answers: [saved("A1", 1)] }));
});

test.for([
  ["model", openModel],
  ["fixture", () => openCore()],
] as const)("a guess that turns out wrong: %s", ([, open]) => {
  const core = open();
  const guess = edit("A1/x", "ann", [set("x", 64)]);
  expect(preview(core, guess).output).toEqual(output({}));
  expect(readShown(core)).toEqual([]);
  expect(readView(core, "decided").clients).toEqual([]);

  expect(load(core, 0, [bytesOf(entry("B1/y", "bot", [created()]))]).output).toEqual(output({}));
  expect(readShown(core)).toEqual([card()]);

  expect(preview(core, guess).output).toEqual(output({}));
  expect(readShown(core)).toEqual([card(["x", 64, "ann"])]);

  const later = [
    entry("A1/x", "ann", [wasSet("x", 64)]),
    entry("B2/z", "bot", [wasSet("x", 9, [64, "ann"])]),
  ];

  expect(load(core, 1, later.map(bytesOf)).output).toEqual(output({}));
  expect(readShown(core)).toEqual([card(["x", 9, "bot"])]);
});

test.for([
  ["model", openModel],
  ["fixture", () => openCore()],
] as const)("reading and faults: %s", ([, open]) => {
  const core = open();
  const first = bytesOf(entry("A1/a", "ann", [created()]));
  load(core, 0, [first]);
  const cutShort = first.slice(0, -1);
  const shown = [card(["x", 5, "ann"])];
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
  const newer = { ...entry("A2/b", "ann", [wasSet("x", 1)]), format: 2 };
  expect(load(core, 1, [bytesOf(newer)]).output).toEqual(output({ fault: Fault.badEntry }));
  expect(readShown(core)).toEqual(shown);
});

test.for([
  ["model", openModel],
  ["fixture", () => openCore()],
] as const)("an input between two pages ends the reading: %s", ([, open]) => {
  const core = open();
  const large = "x".repeat(4000);

  const change = (id: string): Change => ({
    kind: {
      case: "create",
      value: {
        objectId: id,
        type: "t",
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
