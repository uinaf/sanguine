import { DatabaseSync } from "node:sqlite";

import { ask } from "@sanguine.build/core";
import { type ObjectStorage, openObjectJournal } from "@sanguine.build/journal/object";
import {
  array,
  instance,
  null_,
  number,
  object,
  parse,
  pipe,
  string,
  transform,
  union,
} from "valibot";
import { expect, test } from "vite-plus/test";

import {
  asks,
  create,
  edit,
  newCore,
  remove,
  seenUpTo,
  set,
  startRun,
  undoRun,
  view,
} from "../../core/test/words.ts";
import { hears, joined, openWorld } from "../../room/test/harness.ts";
import { eraseObjects } from "../src/erase.ts";

const secret = "a secret";
const canvas = "canvas";
const longest = { entries: 200, bytes: 1_000_000 };

const Blob = pipe(
  instance(Uint8Array),
  transform((bytes) => new Uint8Array(bytes).buffer),
);

function openStorage() {
  const database = new DatabaseSync(":memory:");
  const Value = union([string(), number(), null_(), Blob]);

  const storage: ObjectStorage = {
    sql: {
      databaseSize: 0,
      exec: (query, ...values) => {
        if (query.includes(";")) {
          database.exec(query);

          return [];
        }

        return database
          .prepare(query)
          .all(...values)
          .map((row) =>
            Object.fromEntries(
              Object.entries(row).map(([name, value]) => [name, parse(Value, value)]),
            ),
          );
      },
    },
    transactionSync: (work) => {
      database.exec("BEGIN");

      try {
        const done = work();

        database.exec("COMMIT");

        return done;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
    get: async () => undefined,
    put: async () => {},
    sync: async () => {},
  };

  const Entries = array(object({ entry: instance(Uint8Array) }));

  return {
    database,
    storage,
    entries: () =>
      parse(Entries, database.prepare("SELECT entry FROM entry ORDER BY position").all()).map(
        ({ entry }) => entry,
      ),
  };
}

async function openLog(isDeleted = true) {
  const here = openWorld();
  const ann = await joined(here, "A");
  const agent = await joined(here, "B", { author: "planner for ann" });

  ann.edit(edit("A1/x", "ann", [create("card", { text: secret }), create("other", { text: "b" })]));
  await hears(ann, "A1 saved");
  agent.edit(asks("B1/x", "planner 0/ann", startRun()));
  await hears(agent, "B1 saved");
  agent.edit(seenUpTo(2, edit("B2/x", "planner 2/ann", [remove("card")])));
  await hears(agent, "B2 saved");
  ann.edit(asks("A2/x", "ann", undoRun(2)));
  await hears(ann, "A2 saved");

  for (let number = 3; number <= 120; number += 1) {
    ann.edit(edit(`A${number}/x`, "ann", [set("other", "text", `b${number}`)]));
    await hears(ann, `A${number} saved`);
  }

  if (isDeleted) {
    ann.edit(edit("A121/x", "ann", [remove("card")]));
    await hears(ann, "A121 saved");
  }

  const { storage, database, entries } = openStorage();
  const journal = openObjectJournal(storage, () => "history");
  const claimed = await journal.claim(canvas, "here", "attempt");

  if (claimed.tag !== "claimed") {
    return expect.fail(claimed.tag);
  }

  const owner = { canvas, history: claimed.history, fence: claimed.fence };
  const saved = here.batches.flatMap((batch) => batch.entries);

  await journal.commit({
    ...{ ...owner, log: "", batchId: "one", expectedHead: 0, edits: [] },
    entries: saved,
  });

  const takeSnapshot = async (name: string) => {
    expect(await journal.beginSnapshot(owner, name, 3)).toMatchObject({ tag: "done" });
    await journal.writePart({ canvas, name, number: 0, bytes: Buffer.from(secret) });
    await journal.publishSnapshot(owner, name, 1);
  };

  return { storage, database, entries, takeSnapshot };
}

async function read(entries: ReadonlyArray<Uint8Array>) {
  const core = await newCore();

  ask(core, { case: "load", value: { after: 0, entries } });

  return view(core, "confirmed").whole;
}

test("erasing leaves the same canvas, without the content in the log or in a late snapshot", async () => {
  const { storage, database, entries, takeSnapshot } = await openLog();
  const before = await read(entries());
  let ends = 0;

  await takeSnapshot("first");

  const erasing = eraseObjects(
    {
      ...{ storage, longest },
      rooms: {
        reopen: async () => {
          ends += 1;

          if (ends === 2) {
            await takeSnapshot("late");
          }
        },
      },
    },
    canvas,
    new Set(["card"]),
  );

  await expect(erasing).resolves.toBeUndefined();

  expect(Buffer.concat(entries()).includes(secret)).toBe(false);
  expect(Buffer.concat(entries()).includes("card"), "the object is still in the log").toBe(true);
  expect(database.prepare("SELECT * FROM snapshot_part").all()).toEqual([]);
  expect(database.prepare("SELECT * FROM snapshot").all()).toEqual([]);
  expect(ends, "the last pass finds nothing").toBe(3);
  expect((await read(entries())).objects).toEqual(before.objects);
});

test.each([
  { why: "still on the canvas", isDeleted: false, first: 1, most: longest },
  { why: "the log starts at 2", isDeleted: true, first: 2, most: longest },
  { why: "too many entries", isDeleted: true, first: 1, most: { ...longest, entries: 100 } },
  { why: "too many bytes", isDeleted: true, first: 1, most: { ...longest, bytes: 1000 } },
])("nothing is erased: $why", async ({ why, isDeleted, first, most }) => {
  const { storage, database, entries, takeSnapshot } = await openLog(isDeleted);

  database.prepare("DELETE FROM entry WHERE position < ?").run(first);
  await takeSnapshot("first");

  const before = entries();

  await expect(
    eraseObjects(
      { storage, longest: most, rooms: { reopen: async () => {} } },
      canvas,
      new Set(["card"]),
    ),
  ).rejects.toThrow(why);
  expect(entries()).toEqual(before);
  expect(database.prepare("SELECT name FROM snapshot").all()).toHaveLength(1);
});
