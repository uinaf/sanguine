import { type Change, maxSize } from "@sanguine.build/proto/v1";
import { array, object, parse, string, unknown } from "valibot";
import { expect, test } from "vite-plus/test";

import {
  brief,
  bytesOf,
  create,
  decide,
  edit,
  dropped,
  load,
  newCore,
  readEntries,
  remove,
  set,
  stored,
  tell,
  view,
} from "./words.ts";
import type { Proposal } from "../gen/core.ts";
import { ask, type Core } from "../src/core.ts";

const longest = 65_536;
const text = (length: number): string => "a".repeat(length);
const room = maxSize.canvasObject - 520 - 5 * 257 - 3 * longest;

async function withCards(): Promise<Core> {
  const core = await newCore();

  const fields = { a: text(longest), b: text(longest), c: text(longest), d: text(9), e: 1 };

  ask(
    core,
    decide(edit("S1/s", "ann", [create("card", fields), create("other", { x: 1 }, "note")])),
  );
  ask(core, stored(1));

  return core;
}

const before = {
  "nobody changed the card before": [],
  "an edit of the group changed the card before": [
    edit("P1/x", "bob", [set("card", "e", 2), set("card", "d", text(4))]),
  ],
};

const after = [
  edit("O1/x", "cat", [set("card", "d", text(room + 1))]),
  edit("O2/x", "cat", [set("card", "d", text(room))]),
  edit("O3/x", "cat", [set("card", "d", null), set("card", "e", 3), set("card", "g", 4)]),
  edit("O4/x", "cat", [create("new", { y: 1 })]),
  edit("O5/x", "cat", [remove("card"), set("other", "x", 2)]),
];

const Played = object({
  entries: array(unknown()),
  said: object({ answers: array(string()) }),
  objects: array(unknown()),
  deletedIds: array(string()),
});

async function play(first: ReadonlyArray<Proposal>, refused: ReadonlyArray<Proposal>) {
  const core = await withCards();
  const output = ask(core, decide(...first, ...refused, ...after));

  if (output.case !== "toStore") {
    throw new Error(`the core gave ${output.case}`);
  }

  const { expectedHead, entries } = output.value;
  const said = tell(core, stored(expectedHead + entries.length));
  const { objects, deletedIds } = view(core, "confirmed").whole;

  const whole = { entries: readEntries(entries), said, objects, deletedIds };

  return parse(
    Played,
    JSON.parse(
      JSON.stringify(whole).replaceAll(/a{100,}/gu, ({ length }) => `a text of ${length} letters`),
    ),
  );
}

const wrong: Record<string, Array<Change>> = {
  "sets a field": [set("card", "e", 7)],
  "sets a field twice": [set("card", "e", 7), set("card", "e", 8)],
  "writes a longer text": [set("card", "d", text(500))],
  "writes a shorter text": [set("card", "d", "")],
  "adds a field": [set("card", "f", text(300))],
  "adds two fields and sets one of them": [
    ...[set("card", "f", 1), set("card", "g", 1), set("card", "f", text(300))],
  ],
  "deletes the card": [remove("card")],
  "sets a field and deletes the card": [set("card", "e", 7), remove("card")],
  "creates an object": [create("new", { x: 1 })],
  "creates an object, sets it and deletes it": [
    ...[create("new", { x: 1 }), set("new", "x", 2), remove("new")],
  ],
  "changes two objects": [set("other", "x", 7), set("card", "e", 7), set("other", "x", 8)],
};

for (const [when, first] of Object.entries(before)) {
  test.for(Object.entries(wrong))(
    `nothing stays of a refused edit that %s, when ${when}`,
    async ([, changes]) => {
      const refused = edit("R1/x", "dee", [...changes, set("none", "x", 1)]);
      const [alone, beside] = [await play(first, []), await play(first, [refused])];

      expect(beside.entries).toEqual(alone.entries);
      expect(beside.objects).toEqual(alone.objects);
      expect(beside.deletedIds).toEqual(alone.deletedIds);

      expect(beside.said.answers).toEqual(
        alone.said.answers.toSpliced(first.length, 0, "R1 refused objectMissing"),
      );
      expect(alone.said.answers.slice(-5)).toEqual([
        "O1 refused objectTooLarge",
        ...["O2", "O3", "O4", "O5"].map((name, at) => `${name} saved at ${first.length + at + 2}`),
      ]);
    },
  );
}

test("an end of access has no writers and a dropped one leaves no entry", async () => {
  const core = await newCore();
  const ended = { personId: "ann", endsRuns: true, requestId: new Uint8Array(16), by: "admin" };
  const kind = { case: "accessEnded", value: ended } as const;
  const entry = { format: 6, writers: [], savedAt: 1000, kind };
  expect(brief(core, { case: "endAccess", value: { ...ended, savedAt: 1000 } })).toBe(
    "1 to store after 0",
  );
  expect(brief(core, dropped(1, "forget"))).toBe("nothing");
  expect(brief(core, load(0, bytesOf({ ...entry, writers: [{ id: "ann" }] })))).toBe(
    "fault badEntry",
  );
  expect(brief(core, load(0, bytesOf(entry)))).toBe("nothing");
  expect(brief(core, decide(edit("A1/x", "ann", [create("card")])))).toBe("1 to store after 1");
});
