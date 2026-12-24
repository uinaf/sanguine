import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { maxBytes } from "@sanguine.build/proto/v1";
import { afterEach, expect, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import type { Batch, Journal } from "../src/journal.ts";
import { openSqliteJournal } from "../src/sqlite.ts";

const opened: Array<{ folder: string; databases: Array<DatabaseSync> }> = [];

afterEach(() => {
  for (const { folder, databases } of opened.splice(0)) {
    for (const database of databases) {
      database.close();
    }

    rmSync(folder, { recursive: true, force: true });
  }
});

function newFile() {
  const folder = mkdtempSync(join(tmpdir(), "sanguine-journal-"));
  const databases: Array<DatabaseSync> = [];

  opened.push({ folder, databases });

  return (mode = "WAL", synchronous = "FULL"): DatabaseSync => {
    const database = new DatabaseSync(join(folder, "canvas.db"));

    databases.push(database);
    database.exec(`PRAGMA journal_mode = ${mode}; PRAGMA synchronous = ${synchronous}`);

    return database;
  };
}

const bytes = (...content: Array<number>): Uint8Array => new Uint8Array(content);

async function claimed(): Promise<{ journal: Journal; batch: Batch; database: DatabaseSync }> {
  const database = newFile()();
  const journal = openSqliteJournal(database, () => "history");
  const { history, fence, head } = await journal.claim("canvas");

  const batch = {
    ...{ canvas: "canvas", history, fence, expectedHead: head },
    ...{ batchId: "one", entries: [bytes(1), bytes(2)] },
  };

  return { journal, batch, database };
}

const read = async (journal: Journal, after = 0) => journal.read("canvas", "history", after);

test("a claim raises the fence and keeps the history", async () => {
  const { journal, batch } = await claimed();

  expect(batch).toMatchObject({ history: "history", fence: 1, expectedHead: 0 });
  await journal.commit(batch);
  expect(await journal.claim("canvas")).toEqual({ history: "history", fence: 2, head: 2 });
  expect(await journal.claim("other")).toEqual({ history: "history", fence: 1, head: 0 });
});

test("a batch is stored once, also when it is sent again", async () => {
  const { journal, batch } = await claimed();

  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
  expect(await read(journal)).toEqual({
    tag: "entries",
    entries: [
      { position: 1, entry: bytes(1) },
      { position: 2, entry: bytes(2) },
    ],
  });
  expect(await read(journal, 1)).toEqual({
    tag: "entries",
    entries: [{ position: 2, entry: bytes(2) }],
  });
  expect(await read(journal, 2)).toEqual({ tag: "entries", entries: [] });
});

test("an old owner, another history and another head store nothing", async () => {
  const { journal, batch } = await claimed();

  await journal.commit(batch);
  expect(
    await journal.commit({ ...batch, batchId: "two", expectedHead: 3 }),
    "a head that nobody stored",
  ).toEqual({ tag: "conflict", head: 2 });
  expect(await journal.commit({ ...batch, batchId: "two" }), "an older head").toEqual({
    tag: "conflict",
    head: 2,
  });
  await journal.claim("canvas");

  const late = { ...batch, batchId: "two", expectedHead: 2 };

  expect(await journal.commit(late), "an old owner").toEqual({ tag: "fenced", fence: 2 });
  expect(await journal.commit(batch)).toEqual({ tag: "fenced", fence: 2 });
  expect(
    await journal.commit({ ...late, fence: 2, history: "older", entries: [bytes(9)] }),
    "another history",
  ).toEqual({
    tag: "fenced",
    fence: 2,
  });
  expect(await journal.commit({ ...late, canvas: "nobody's" })).toEqual({
    tag: "fenced",
    fence: 0,
  });
  expect(await read(journal)).toMatchObject({ entries: { length: 2 } });
});

test("a batch that fails leaves nothing behind and can be sent again", async () => {
  const { journal, batch, database } = await claimed();

  database.exec(`
    CREATE TRIGGER full BEFORE INSERT ON entry WHEN NEW.position = 2
    BEGIN SELECT RAISE(ABORT, 'the disk is full'); END
  `);
  expect(await journal.commit(batch)).toEqual({ tag: "failed", reason: "unavailable" });
  expect(await read(journal)).toEqual({ tag: "entries", entries: [] });
  database.exec("DROP TRIGGER full");
  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
});

test("a commit that fails at the end is unknown", async () => {
  const { journal, batch, database } = await claimed();

  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE late (canvas TEXT REFERENCES canvas (id) DEFERRABLE INITIALLY DEFERRED) STRICT;
    CREATE TRIGGER late AFTER INSERT ON entry BEGIN INSERT INTO late VALUES ('nobody'); END
  `);
  expect(await journal.commit(batch)).toEqual({ tag: "unknown" });
  database.exec("DROP TRIGGER late");
  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
});

test("another process that holds the database makes a commit fail, not vanish", async () => {
  const open = newFile();
  const [ours, theirs] = [open(), open()];
  const journal = openSqliteJournal(ours, () => "history");
  const { history, fence } = await journal.claim("canvas");

  const batch = {
    ...{ canvas: "canvas", history, fence, expectedHead: 0 },
    ...{ batchId: "one", entries: [bytes(1)] },
  };

  theirs.exec("BEGIN IMMEDIATE");
  expect(await journal.commit(batch)).toEqual({ tag: "failed", reason: "unavailable" });
  theirs.exec("ROLLBACK");
  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 1 });
});

test("the largest entry fits, and one above the limit of SQLite is too large", async () => {
  const { journal, batch, database } = await claimed();
  const largest = new Uint8Array(maxBytes.entry).fill(7);

  expect(await journal.commit({ ...batch, entries: [largest] })).toEqual({
    tag: "stored",
    head: 1,
  });

  const reading = await read(journal);
  const [row] = reading.tag === "entries" ? reading.entries : [];

  expect(Buffer.compare(row?.entry ?? bytes(), largest)).toBe(0);
  database.limits.length = 1000;
  expect(
    await journal.commit({
      ...batch,
      ...{ batchId: "two", expectedHead: 1, entries: [new Uint8Array(2000)] },
    }),
  ).toEqual({ tag: "failed", reason: "too_large" });
});

test("a read says when the log starts later, has a gap or has another history", async () => {
  const { journal, batch, database } = await claimed();

  await journal.commit({ ...batch, entries: [bytes(1), bytes(2), bytes(3)] });
  expect(await journal.read("canvas", "older", 0)).toEqual({ tag: "restored", history: "history" });
  database.exec("DELETE FROM entry WHERE position = 2");
  await expect(read(journal)).rejects.toThrow("has a gap after position 0");
  database.exec("UPDATE canvas SET head = 2");

  const answer = await read(journal).then(
    ({ tag, ...rest }) =>
      `${tag} at ${"entries" in rest ? rest.entries.map(({ position }) => position).join() : ""}`,
    String,
  );

  expect(answer, "as many rows as the head says").toContain("has a gap");
  database.exec("UPDATE canvas SET head = 3; DELETE FROM entry WHERE position = 1");
  expect(await read(journal)).toEqual({ tag: "starts_at", position: 3 });
});

function startWith(database: DatabaseSync): string {
  try {
    openSqliteJournal(database, () => "history");

    return "the journal starts";
  } catch (error) {
    return String(error);
  }
}

test.for([
  ["WAL", "NORMAL", "synchronous is 1"],
  ["WAL", "OFF", "synchronous is 0"],
  ["DELETE", "NORMAL", "synchronous is 1"],
  ["MEMORY", "FULL", 'journal_mode is "memory"'],
])("a journal in mode %s with synchronous %s does not start", ([mode, synchronous, message]) => {
  const database = newFile()(mode, synchronous);

  expect(startWith(database)).toContain(message);
});

test("a journal starts only when the largest entry fits in a row", async () => {
  const database = newFile()();

  database.limits.length = maxBytes.entry + 1;
  expect(startWith(database)).toContain("cannot store an entry");
  database.limits.length = maxBytes.entry + 1024;

  const journal = openSqliteJournal(database, () => "history");
  const { history, fence, head } = await journal.claim("canvas");

  expect(
    await journal.commit({
      ...{ canvas: "canvas", history, fence, expectedHead: head, batchId: "one" },
      entries: [new Uint8Array(maxBytes.entry)],
    }),
  ).toEqual({ tag: "stored", head: 1 });
});
