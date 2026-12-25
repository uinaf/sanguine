import { decodeEntry, type Entry } from "@sanguine.build/proto/v1";
import { ask, type Proposal } from "@sanguine.build/core";
import { expect, test } from "vite-plus/test";

import { bytesOf, create, edit, newCore, remove, set, usualTime } from "../../core/test/words.ts";
import { areOf as areOfAt } from "../src/match.ts";

const areOf = (entries: ReadonlyArray<Uint8Array>, proposals: Array<Proposal>): boolean =>
  areOfAt(entries, proposals, usualTime);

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
  savedAt = usualTime,
): Promise<ReadonlyArray<Uint8Array>> {
  const output = ask(await newCore(), { case: "decide", value: { proposals, savedAt } });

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
  expect(areOf(entries, group)).toBe(true);
  expect(areOf([], group), "a group without an entry").toBe(true);
});

test("entries in another order, or one too many, are not those of the group", async () => {
  const [one, two] = await entriesOf(group);

  expect(one && two && [areOf([two, one], group), areOf([one, one, two], group)]).toEqual([
    false,
    false,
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

const end = (isRight: boolean | undefined): string => (isRight === true ? "stored" : "held");

const by = (author: string) => edit("A1/x", author, [create("card")]);

test.each([
  ["another run", "bot 8/ann"],
  ["another person", "bot 7/ben"],
  ["another agent", "cat 7/ann"],
  ["a person in place of an agent", "bot"],
])("an entry with %s is not the one of the edit of an agent", async (_, author) => {
  const right = by("bot 7/ann");

  expect(end(areOf(await entriesOf([right]), [right]))).toBe("stored");
  expect(end(areOf(await entriesOf([by(author)]), [right]))).toBe("held");
  expect(end(areOf(await entriesOf([right]), [by(author)]))).toBe("held");
});

test("an entry with another time is not the one of the edit", async () => {
  const right = edit("A1/x", "ann", [create("card")]);

  expect(end(areOf(await entriesOf([right], usualTime), [right]))).toBe("stored");
  expect(end(areOf(await entriesOf([right], usualTime + 1), [right]))).toBe("held");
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

  expect([1, 2, 3].filter(fits), "the formats that fit").toEqual([2]);
});
