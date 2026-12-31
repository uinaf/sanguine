import type { Place, Reading } from "@sanguine.build/journal";
import { type Author, encodeEntry, type Entry, RunEnd } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { hasEnded } from "../src/ended.ts";

const run = 3;
const owner = { canvas: "weeks", history: "now", fence: 2 };
const asked = { owner, run, countsIn: "now", agent: "Pip", person: "ann", through: 5 };

const ann: Author = { id: "ann" };
const pip: Author = { id: "Pip", agent: { run, personId: "ann" } };

const edit = {
  ...{ clientId: "page", number: 1, oldestOpenEdit: 1 },
  digest: new Uint8Array(32),
};

const bytesOf = (writers: Entry["writers"], kind: Entry["kind"]): Uint8Array => {
  const encoded = encodeEntry({ format: 5, writers, savedAt: 1, kind });

  return encoded.ok ? encoded.bytes : expect.fail("the schema refuses it");
};

const entryOf = (writer: Author, kind: Entry["kind"]): Uint8Array => bytesOf([writer], kind);

const startBy = (writer: Author) =>
  entryOf(writer, { case: "runStarted", value: { ...edit, name: "Draw", plannedObjects: 0 } });

const endOf = (ended: number, reason: RunEnd = RunEnd.stopped) =>
  entryOf(ann, { case: "runEnded", value: { ...edit, run: ended, reason } });

const undoOf = (undone: number) =>
  entryOf(ann, { case: "undo", value: { ...edit, run: undone, objects: [], returned: [] } });

const accessEnd = (personId: string, endsRuns: boolean) =>
  bytesOf([], {
    case: "accessEnded",
    value: { personId, endsRuns, by: "owner", requestId: new Uint8Array(16).fill(1) },
  });

const start = startBy(pip);
const other = endOf(1);
const end = endOf(run);

const logOf = (entries: ReadonlyArray<Uint8Array>, skipped = 0) => ({
  read: async (_: Place, after: number): Promise<Reading> => {
    const entry = entries[after - run + 1];

    return {
      ...{ tag: "entries", head: run + entries.length - 1 },
      entries: entry === undefined ? [] : [{ position: after + 1 + skipped, entry }],
    };
  },
});

test.each([
  ["stopped", end],
  ["finished", endOf(run, RunEnd.finished)],
  ["failed", endOf(run, RunEnd.failed)],
  ["undone", undoOf(run)],
  ["cut off by a removal of its person", accessEnd("ann", true)],
])("a run that is %s has ended", async (_, last) => {
  expect(await hasEnded(logOf([start, other, last]), asked)).toBe(true);
});

test.each([
  ["it is open", [start, other], {}],
  ["another run was undone", [start, undoOf(1)], {}],
  ["its end is not confirmed yet", [start, other, end], { through: 4 }],
  ["its person only got other permissions", [start, accessEnd("ann", false)], {}],
  ["another person was removed", [start, accessEnd("bob", true)], {}],
  ["the removal is not confirmed yet", [start, other, accessEnd("ann", true)], { through: 4 }],
  ["another agent began it", [startBy({ ...pip, id: "Pop" }), end], {}],
  [
    "it began for another person",
    [startBy({ id: "Pip", agent: { run, personId: "bob" } }), end],
    {},
  ],
  ["no run began there", [other, end], {}],
  ["an entry cannot be read", [start, new Uint8Array([255]), end], {}],
  ["its number is from another history", [start, end], { countsIn: "before" }],
  ["the edit names no run", [start, end], { run: 0 }],
])("nobody says that a run has ended when %s", async (_, entries, more) => {
  expect(await hasEnded(logOf(entries), { ...asked, ...more })).toBe(false);
});

test("a log with a gap, a later start, another history or a newer claim says nothing", async () => {
  expect(await hasEnded(logOf([start, end], 1), asked)).toBe(false);

  const answers: ReadonlyArray<Reading> = [
    { tag: "starts_at", position: 5 },
    { tag: "restored", history: "next", earlier: ["now"] },
    { tag: "other_fence", fence: 3 },
  ];

  for (const answer of answers) {
    expect(await hasEnded({ read: async () => answer }, asked), answer.tag).toBe(false);
  }
});
