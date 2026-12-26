import { type Agent, decodeEntry, type Entry } from "@sanguine.build/proto/v1";
import { ask, type Proposal } from "@sanguine.build/core";
import { expect, test } from "vite-plus/test";

import {
  asks,
  bytesOf,
  create,
  createAt,
  edit,
  endRun,
  move,
  newCore,
  remove,
  set,
  setOrder,
  setPoint,
  startRun,
  undoRun,
  usualTime,
} from "../../core/test/words.ts";
import { findWrongBatch } from "../src/match.ts";

function named(proposals: ReadonlyArray<Proposal>, refused?: Proposal, head = 0) {
  let position = head;

  return proposals.map((each) => {
    position += each === refused ? 0 : 1;

    return {
      clientId: each.edit.clientId,
      editNumber: each.edit.number,
      position: each === refused ? 0 : position,
    };
  });
}

const areOf = (
  entries: ReadonlyArray<Uint8Array>,
  proposals: ReadonlyArray<Proposal>,
  head = 0,
  refused?: Proposal,
): boolean =>
  findWrongBatch(
    { expectedHead: head, entries, decided: named(proposals, refused, head) },
    proposals,
    usualTime,
  ) === undefined;

const everyValue = {
  ...{ nothing: null, flag: true, whole: -64, text: "Мы 漢字 🩸" },
  data: new Uint8Array([0, 1, 255]),
};

const group = [
  edit("A1/x", "ann", [create("card", everyValue), set("card", "text", "é"), create("old")]),
  edit("B1/x", "bob", [set("gone", "text", "refused, so it has no entry")]),
  edit("B2/x", "bob", [remove("old"), set("card", "data", new Uint8Array([7]))]),
];

async function entriesOf(
  proposals: Array<Proposal>,
  { savedAt = usualTime, begun = [] }: { savedAt?: number; begun?: Array<Proposal> } = {},
): Promise<ReadonlyArray<Uint8Array>> {
  const core = await newCore();

  if (begun.length > 0) {
    ask(core, { case: "decide", value: { proposals: begun, savedAt, heldIds: [] } });
    ask(core, { case: "stored", value: { head: begun.length } });
  }

  const output = ask(core, { case: "decide", value: { proposals, savedAt, heldIds: [] } });

  if (output.case !== "toStore") {
    throw new Error(`the core gave ${output.case}`);
  }

  return output.value.entries;
}

function changed(bytes: Uint8Array | undefined, change: (entry: Entry) => Entry): Uint8Array {
  const entry = decodeEntry(bytes ?? new Uint8Array());

  if (!entry.ok) {
    throw new Error("the core made an entry that the schema refuses");
  }

  return bytesOf(change(entry.value));
}

test("the entries of a group are those of its edits, with every kind of change and value", async () => {
  const entries = await entriesOf(group);

  expect(entries).toHaveLength(2);
  expect(areOf(entries, group, 0, group[1])).toBe(true);
});

test("entries in another order, or one too many, are not those of the group", async () => {
  const [one, two] = await entriesOf(group);

  expect(
    one &&
      two &&
      [[two, one], [one, one, two], [one]].map((each) => areOf(each, group, 0, group[1])),
  ).toEqual([false, false, false]);
});

test("a group in which the core names other edits, or other positions, is wrong", async () => {
  const entries = await entriesOf(group);
  const right = named(group, group[1]);

  const why = (decided: typeof right) =>
    findWrongBatch({ expectedHead: 0, entries, decided }, group, usualTime);

  const placed = (...positions: Array<number>) =>
    right.map((each, index) => ({ ...each, position: positions[index] ?? 0 }));

  expect(why(right)).toBeUndefined();
  expect([[], right.slice(1), [...right, ...right.slice(2)], right.toReversed()].map(why)).toEqual(
    Array.from({ length: 4 }, () => "the core decided another edit"),
  );
  expect(
    [placed(1, 0, 0), placed(1, 2, 0), placed(1, 0, 3), placed(2, 0, 1), placed(1, 2, 3)].map(why),
  ).toEqual(Array.from({ length: 5 }, () => "the core made an entry with other content"));
});

test("the core may stop early, and then its entries are those of the first edits", async () => {
  const entries = await entriesOf(group);
  const decided = named(group, group[1]);

  const why = (count: number, stored: number) =>
    findWrongBatch(
      { expectedHead: 0, entries: entries.slice(0, stored), decided: decided.slice(0, count) },
      group,
      usualTime,
    );

  expect([why(1, 1), why(2, 1), why(3, 2)]).toEqual([undefined, undefined, undefined]);
  expect([why(1, 2), why(2, 0)]).toEqual([
    "the core made an entry with other content",
    "the core made an entry with other content",
  ]);
});

const others: Record<string, Proposal> = {
  "another author": edit("A1/x", "bob", [create("card", { text: "ab" })]),
  "another client": edit("B1/x", "ann", [create("card", { text: "ab" })]),
  "another number": edit("A2/x", "ann", [create("card", { text: "ab" })]),
  "another digest": edit("A1/y", "ann", [create("card", { text: "ab" })]),
  "another id": edit("A1/x", "ann", [create("care", { text: "ab" })]),
  "another name": edit("A1/x", "ann", [create("card", { test: "ab" })]),
  "another text": edit("A1/x", "ann", [create("card", { text: "a\u0000" })]),
  "a shorter text": edit("A1/x", "ann", [create("card", { text: "a" })]),
  "another kind of value": edit("A1/x", "ann", [create("card", { text: 7 })]),
  "one field more": edit("A1/x", "ann", [create("card", { text: "ab", x: 1 })]),
  "one field less": edit("A1/x", "ann", [create("card")]),
  "one change more": edit("A1/x", "ann", [create("card", { text: "ab" }), create("more")]),
};

test.each(Object.entries(others))(
  "an entry with %s is not the one of the edit",
  async (_, wrong) => {
    const right = edit("A1/x", "ann", [create("card", { text: "ab" })]);

    expect(areOf(await entriesOf([right]), [right])).toBe(true);
    expect(areOf(await entriesOf([wrong]), [right])).toBe(false);
  },
);

test("a new object with its fields in another order is not the one of the edit", async () => {
  const [right, wrong] = [
    { a: 1, b: 2 },
    { b: 2, a: 1 },
  ].map((fields) => edit("A1/x", "ann", [create("card", fields)]));

  if (right === undefined || wrong === undefined) {
    throw new Error("there are no two edits");
  }

  expect(areOf(await entriesOf([right]), [right])).toBe(true);
  expect(areOf(await entriesOf([wrong]), [right])).toBe(false);
});

const end = (isRight: boolean | undefined): string => (isRight === true ? "stored" : "held");

const begun = [
  asks("S1/s", "bot for ann", startRun("one")),
  asks("S2/s", "bot for ann", startRun("two")),
];

const theirs = (of: Proposal, wrong = of) => ({ of, wrong });
const inRun = (run: number) => edit("A1/x", `bot ${run}/ann`, [create("card")]);

test.each([
  ["another run", theirs(inRun(1), inRun(2))],
  [
    "another name of a start",
    theirs(asks("A1/x", "bot for ann", startRun()), asks("A1/x", "bot for ann", startRun("play"))),
  ],
  [
    "another plan of a start",
    theirs(
      asks("A1/x", "bot for ann", startRun("work", 3)),
      asks("A1/x", "bot for ann", startRun("work", 4)),
    ),
  ],
  ["another run to end", theirs(asks("A1/x", "ann", endRun(1)), asks("A1/x", "ann", endRun(2)))],
  [
    "another reason for an end",
    theirs(asks("A1/x", "ann", endRun(1)), asks("A1/x", "ann", endRun(1, "stopped"))),
  ],
  ["another run to undo", theirs(asks("A1/x", "ann", undoRun(1)), asks("A1/x", "ann", undoRun(2)))],
  [
    "an end in place of an undo",
    theirs(asks("A1/x", "ann", undoRun(1)), asks("A1/x", "ann", endRun(1))),
  ],
  [
    "an undo in place of an end",
    theirs(asks("A1/x", "ann", endRun(1)), asks("A1/x", "ann", undoRun(1))),
  ],
])("an entry with %s is not the one of the edit", async (_, { of, wrong }) => {
  expect(end(areOf(await entriesOf([of], { begun }), [of], begun.length))).toBe("stored");
  expect(end(areOf(await entriesOf([wrong], { begun }), [of], begun.length))).toBe("held");
});

const withAgent =
  (agent: Partial<Agent> | undefined) =>
  ({ writers: [first, ...others], ...entry }: Entry): Entry => ({
    ...entry,
    writers: [
      first?.agent && agent
        ? { ...first, agent: { ...first.agent, ...agent } }
        : { id: first?.id ?? "nobody" },
      ...others,
    ],
  });

test.each([
  ["another person", inRun(1), withAgent({ personId: "ben" })],
  ["a person in place of an agent", inRun(1), withAgent(undefined)],
  [
    "another number than its position for a new run",
    asks("A1/x", "bot for ann", startRun()),
    withAgent({ run: 2 }),
  ],
])("an entry with %s is not the one of an agent", async (_, right, change) => {
  const [entry] = await entriesOf([right], { begun });

  expect(end(entry && areOf([entry], [right], begun.length))).toBe("stored");
  expect(end(areOf([changed(entry, change)], [right], begun.length))).toBe("held");
});

test("an entry with another time is not the one of the edit", async () => {
  const right = edit("A1/x", "ann", [create("card")]);

  expect(end(areOf(await entriesOf([right]), [right]))).toBe("stored");
  expect(end(areOf(await entriesOf([right], { savedAt: usualTime + 1 }), [right]))).toBe("held");
});

const start = create("card", { x: 1, data: new Uint8Array([1, 2]) });

test.each([
  ["another field", set("card", "x", 5), set("card", "y", 5)],
  ["another whole number", set("card", "x", 5), set("card", "x", 6)],
  [
    "other bytes",
    set("card", "x", new Uint8Array([1, 2])),
    set("card", "x", new Uint8Array([1, 3])),
  ],
  ["another object removed", remove("card"), remove("other")],
  ["a removed object in place of a field", set("card", "x", 5), remove("card")],
  ["nothing in place of false", set("card", "x", false), set("card", "x", null)],
  ["another point", setPoint("card", 5), setPoint("card", 6)],
  ["a point of another object", setPoint("card", 5), setPoint("other", 5)],
  ["another order key", setOrder("card", "70"), setOrder("card", "71")],
  ["an order key of another object", setOrder("card", "70"), setOrder("other", "70")],
  ["a move to another parent", move("card", { in: "other" }), move("card", {})],
  ["a move to another point", move("card", { x: 1 }), move("card", { x: 2 })],
  ["a move with another order key", move("card", { order: "70" }), move("card", {})],
  ["a move of another object", move("card", {}), move("other", {})],
  ["an order set in place of a move", move("card", { order: "70" }), setOrder("card", "70")],
  ["a new object in another parent", createAt("new", { in: "card" }), createAt("new", {})],
  ["a new object at another point", createAt("new", { y: 1 }), createAt("new", {})],
])("a later change with %s is found", async (_, asked, stored) => {
  const right = edit("A1/x", "ann", [start, create("other"), asked]);
  const wrong = edit("A1/x", "ann", [start, create("other"), stored]);

  expect(areOf(await entriesOf([right]), [right])).toBe(true);
  expect(areOf(await entriesOf([wrong]), [right])).toBe(false);
});

test("another type is found, and bytes that are no entry are never one", async () => {
  const right = edit("A1/x", "ann", [create("card")]);
  const [entry] = await entriesOf([right]);

  const other = changed(entry, ({ kind: edit, ...each }) => ({
    ...each,
    kind:
      edit.case === "edit"
        ? {
            case: "edit",
            value: {
              ...edit.value,
              changes: edit.value.changes.map(({ kind }) =>
                kind.case === "created"
                  ? { kind: { ...kind, value: { ...kind.value, type: "?" } } }
                  : { kind },
              ),
            },
          }
        : edit,
  }));

  expect(areOf([other], [right])).toBe(false);
  expect(areOf([new Uint8Array([255])], [right])).toBe(false);
});

test("an entry of another format is not the one of the edit", async () => {
  const right = edit("A1/x", "ann", [create("card")]);
  const [entry] = await entriesOf([right]);

  const fits = (format: number): boolean =>
    areOf([changed(entry, (each) => ({ ...each, format }))], [right]);

  expect([5, 6, 7].filter(fits), "the formats that fit").toEqual([6]);
});
