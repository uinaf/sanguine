import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { maxBytes } from "@sanguine.build/proto/v1";
import { number, object, parse } from "valibot";
import { afterEach, expect, onTestFinished, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import { openSqliteClients, openSqliteJournal } from "../src/sqlite.ts";
import { type Reopened, undoNativeWork } from "./native-undo.ts";
import { startProcess } from "./second-process.ts";
import { settings, sqliteFile } from "./sqlite-file.ts";
import { digestOf } from "./digest.ts";
import { formatsInUse } from "./formats.ts";
import { undoTenThousand } from "./undo.ts";
import { testSnapshots } from "./snapshot-suite.ts";
import {
  bytes,
  type Claimed,
  claimed,
  isTaken,
  testJournal,
  testJournalPages,
  whatItReads,
} from "../../testing/src/suite.ts";
import { steps } from "../../testing/src/steps.ts";
import { takes } from "../../testing/src/takes.ts";

const files: Array<{ folder: string; databases: Array<DatabaseSync> }> = [];

afterEach(() => {
  for (const { folder, databases } of files.splice(0)) {
    for (const database of databases) {
      database.close();
    }

    rmSync(folder, { recursive: true, force: true });
  }
});

function newFile() {
  const folder = mkdtempSync(join(tmpdir(), "sanguine-journal-"));
  const databases: Array<DatabaseSync> = [];

  files.push({ folder, databases });

  return (mode = "WAL", synchronous = "FULL", fullfsync = "ON"): DatabaseSync => {
    const database = new DatabaseSync(join(folder, "canvas.db"));

    databases.push(database);
    database.enableDefensive(mode !== "OFF");
    database.exec(
      `PRAGMA journal_mode = ${mode}; PRAGMA synchronous = ${synchronous}; PRAGMA fullfsync = ${fullfsync}`,
    );

    return database;
  };
}

async function opened(): Promise<Claimed & { database: DatabaseSync }> {
  const database = newFile()();

  return { ...(await claimed(openSqliteJournal(database, () => "history"))), database };
}

testJournal(sqliteFile);

testJournalPages(sqliteFile);

testSnapshots(sqliteFile);

test("one entry undoes 10,000 creates on SQLite", async () => {
  await undoTenThousand(await opened());
});

function reopenedFile(): Reopened {
  const folder = mkdtempSync(join(tmpdir(), "sanguine-journal-"));
  const file = join(folder, "canvas.db");
  const children = new Set<ChildProcess>();

  onTestFinished(() => {
    for (const child of children) {
      child.kill("SIGKILL");
    }

    rmSync(folder, { recursive: true, force: true });
  });

  return {
    open: async () => {
      const database = new DatabaseSync(file);

      database.exec(settings);

      return {
        journal: openSqliteJournal(database, () => "history"),
        close: async () => {
          database.close();
        },
      };
    },
    dies: async (batch, step) => {
      const { endsAt } = await startProcess("writer.ts", [file], children);

      expect(await endsAt(batch, step), `the end of the process ${step}`).toBe("SIGKILL");
    },
  };
}

test.each(steps)("an undo of 16 native changes on SQLite survives a kill %s", async (step) => {
  await undoNativeWork(reopenedFile(), { changes: 16, step });
});

test("one entry undoes 10,000 native changes on SQLite, also after a kill", async () => {
  await undoNativeWork(reopenedFile(), { changes: 10_000, step: "after the entries" });
});

test("a step of a snapshot whose commit fails at the end is unknown, and can be sent again", async () => {
  const database = newFile()();
  const journal = openSqliteJournal(database, () => "history");
  const { batch } = await claimed(journal);

  await journal.commit(batch);
  await journal.beginSnapshot(batch, "a", 2);
  await journal.writePart({ canvas: "canvas", name: "a", number: 0, bytes: bytes(1) });
  database.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE late (canvas TEXT REFERENCES canvas (id) DEFERRABLE INITIALLY DEFERRED) STRICT;
    CREATE TRIGGER late AFTER UPDATE ON snapshot BEGIN INSERT INTO late VALUES ('nobody'); END
  `);
  expect(await journal.publishSnapshot(batch, "a", 1)).toEqual({ tag: "unknown" });
  database.exec("DROP TRIGGER late");
  expect(await journal.listSnapshots(batch)).toMatchObject({ snapshots: [] });
  expect(await journal.publishSnapshot(batch, "a", 1)).toEqual({ tag: "done" });
});

test("a batch that fails leaves nothing behind and can be sent again", async () => {
  const { journal, batch, database } = await opened();

  database.exec(`
    CREATE TRIGGER full BEFORE INSERT ON entry WHEN NEW.position = 2
    BEGIN SELECT RAISE(ABORT, 'the disk is full'); END
  `);
  expect(await journal.commit(batch)).toEqual({ tag: "failed", reason: "unavailable" });
  expect(await whatItReads(journal, batch)).toBe("");
  database.exec("DROP TRIGGER full");
  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
});

test("a commit that fails at the end is unknown", async () => {
  const { journal, batch, database } = await opened();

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
  const { history, fence } = await takes(journal, "canvas");

  const batch = {
    ...{ canvas: "canvas", log: "", history, fence, expectedHead: 0 },
    ...{ batchId: "one", entries: [bytes(1)] },
  };

  theirs.exec("BEGIN IMMEDIATE");
  expect(await journal.commit(batch)).toEqual({ tag: "failed", reason: "unavailable" });
  theirs.exec("ROLLBACK");
  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 1 });
});

test("a store that does not answer neither keeps a claim nor ends it, and finds nothing out", async () => {
  const open = newFile();
  const [ours, theirs] = [open("DELETE"), open("DELETE")];
  const { journal, batch } = await claimed(openSqliteJournal(ours, () => "history"));

  theirs.exec("BEGIN EXCLUSIVE");
  expect(await journal.renew(batch).catch(() => "no answer")).toBe("no answer");

  const search = () =>
    journal.find(batch, [{ madeAt: 0, random: new Uint8Array(16) }]).catch(() => "no answer");

  expect(await search()).toBe("no answer");
  theirs.exec("ROLLBACK");
  expect(await journal.renew(batch)).toBe("held");
  expect(await search()).toEqual({ tag: "found", head: 0, start: 1, edits: [undefined] });
});

test("a question about edits does not wait for a writer", async () => {
  const open = newFile();
  const [ours, theirs] = [open(), open()];
  const { journal, batch } = await claimed(openSqliteJournal(ours, () => "history"));

  theirs.exec("BEGIN IMMEDIATE");
  expect(
    await journal.find(batch, [{ madeAt: 0, random: new Uint8Array(16) }]).catch(() => "no answer"),
  ).toEqual({ tag: "found", head: 0, start: 1, edits: [undefined] });
  theirs.exec("ROLLBACK");
});

test("a file that may not grow says that it is full, and stores nothing", async () => {
  const { journal, batch, database } = await opened();
  const large = { ...batch, entries: [new Uint8Array(100_000)] };

  database.exec("PRAGMA max_page_count = 1");
  expect(await journal.commit(large)).toEqual({ tag: "failed", reason: "full" });
  database.exec("PRAGMA max_page_count = 1000000");
  expect(await whatItReads(journal, batch)).toBe("");
  expect(await journal.commit(large)).toEqual({ tag: "stored", head: 1 });
});

test("an entry above the limit of SQLite is too large", async () => {
  const { journal, batch, database } = await opened();

  database.limits.length = 1000;
  expect(await journal.commit({ ...batch, entries: [new Uint8Array(2000)] })).toEqual({
    tag: "failed",
    reason: "too_large",
  });
});

test("an entry beyond the head is refused", async () => {
  const { journal, batch, database } = await opened();

  await journal.commit({ ...batch, entries: [bytes(1), bytes(2), bytes(3)] });
  database.exec("UPDATE log SET head = 2");
  expect(await whatItReads(journal, batch)).toBe("an error");
});

test("a log is read in order, also when SQLite finds it with another index", async () => {
  const { journal, batch, database } = await opened();

  await journal.commit(batch);
  database.exec("CREATE INDEX other ON entry (canvas, log, position DESC, entry)");
  expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2");
});

const afterTheCheck = 2;

test("a question about edits is answered from one moment, also when the canvas is restored", async () => {
  const digest = new Uint8Array(32);
  const names = [new Uint8Array(16).fill(1), new Uint8Array(16).fill(2)];

  for (const restoredAt of ["edit 2", "edit 1", "the log"]) {
    const open = newFile();
    const [ours, theirs] = [open(), open()];
    const { journal, batch } = await claimed(openSqliteJournal(ours, () => "history"));

    await journal.commit({
      ...batch,
      edits: names.map((random, index) => ({ madeAt: 0, random, position: index + 1, digest })),
    });

    const restoreAt = (place: string): void => {
      if (place === restoredAt) {
        theirs.exec(`
          DELETE FROM edit; DELETE FROM entry; UPDATE log SET head = 5;
          UPDATE canvas SET history = 'restored'
        `);
      }
    };

    const { canvas, history, fence } = batch;
    let named = 0;

    const finding = await journal.find(
      {
        ...{ canvas, history, fence },
        get log() {
          named += 1;

          if (named === afterTheCheck) {
            restoreAt("the log");
          }

          return "";
        },
      },
      names.map((random, index) => ({
        random,
        get madeAt() {
          restoreAt(`edit ${index + 1}`);

          return 0;
        },
      })),
    );

    expect(
      finding.tag === "found"
        ? [finding.head, finding.start, ...finding.edits.map((edit) => edit?.position)]
        : finding,
      `restored just before it reads ${restoredAt}`,
    ).toEqual([2, 1, 1, 2]);
    expect(await journal.find(batch, [])).toEqual({
      ...{ tag: "restored", history: "restored", earlier: [] },
    });
  }
});

test("a read is answered from one moment, also when the canvas is restored", async () => {
  const open = newFile();
  const [ours, theirs] = [open(), open()];
  const { journal, batch } = await claimed(openSqliteJournal(ours, () => "history"));

  await journal.commit(batch);

  const { canvas, history, fence } = batch;
  let named = 0;

  const reading = await journal.read(
    {
      ...{ canvas, history, fence },
      get log() {
        named += 1;

        if (named === afterTheCheck) {
          theirs.exec(`
            BEGIN; DELETE FROM entry; DELETE FROM log;
            UPDATE canvas SET history = 'restored', fence = 1; COMMIT
          `);
        }

        return "";
      },
    },
    0,
  );

  expect(reading.tag === "entries" ? [reading.head, reading.entries.length] : reading).toEqual([
    2, 2,
  ]);
  expect(await whatItReads(journal, batch)).toBe("restored to restored");
});

test("a part of a log ends at 1 MiB", async () => {
  const { journal, batch } = await opened();
  const small = Array.from({ length: 10 }, () => new Uint8Array(256 * 1024));

  await journal.commit({ ...batch, entries: [...small, new Uint8Array(1024 * 1024), bytes(12)] });

  const lengthAfter = async (after: number) => {
    const reading = await journal.read(batch, after);

    return reading.tag === "entries" ? [reading.head, reading.entries.length] : reading;
  };

  expect(await lengthAfter(0)).toEqual([12, 4]);
  expect(await lengthAfter(10), "the first entry fills the part").toEqual([12, 1]);
});

test("a file with one log for each canvas is refused, and stays as it was", async () => {
  const database = newFile()();

  database.exec(`
    CREATE TABLE canvas (
      id TEXT PRIMARY KEY, history TEXT NOT NULL, fence INTEGER NOT NULL, head INTEGER NOT NULL,
      batch TEXT
    ) STRICT;
    CREATE TABLE entry (
      canvas TEXT NOT NULL REFERENCES canvas (id), position INTEGER NOT NULL, entry BLOB NOT NULL,
      PRIMARY KEY (canvas, position)
    ) STRICT;
    CREATE TABLE edit (
      canvas TEXT NOT NULL REFERENCES canvas (id), made_at INTEGER NOT NULL, random BLOB NOT NULL,
      position INTEGER NOT NULL, digest BLOB NOT NULL,
      PRIMARY KEY (canvas, made_at, random)
    ) STRICT, WITHOUT ROWID;
  `);

  const before = tablesOf(database);

  expect(startWith(database)).toContain("this file is from an older version");
  expect(tablesOf(database)).toEqual(before);
});

const tablesOf = (database: DatabaseSync) =>
  database.prepare("SELECT name, sql FROM sqlite_schema ORDER BY name").all();

test("a file with tables of another version is refused, and stays as it was", async () => {
  const { database, journal, batch } = await opened();

  await journal.commit(batch);
  expect(startWith(database), "its own version").toBe("the journal starts");

  for (const [change, why] of [
    [
      "UPDATE journal SET version = 8, oldest = 7; ALTER TABLE canvas RENAME COLUMN earlier TO past",
      "moved the tables of this journal on to the version 8, and they take no server below 7. This one has 6. Start the newer release again",
    ],
    [
      "UPDATE journal SET version = 5, oldest = 5",
      "its tables have the version 5, and this server needs 6",
    ],
    [
      "DROP TABLE journal; CREATE TABLE journal (version INTEGER NOT NULL) STRICT; INSERT INTO journal VALUES (5)",
      "its tables have the version 5, and this server needs 6",
    ],
    ["DELETE FROM journal", "its tables have the version none, and this server needs 6"],
  ] as const) {
    database.exec(change);

    const before = tablesOf(database);

    expect(startWith(database), change).toContain(why);
    expect(tablesOf(database), change).toEqual(before);
  }
});

test("a server opens tables that moved on when they still take it, and saves", async () => {
  const { database, batch } = await opened();

  database.exec(`
    UPDATE journal SET version = 7;
    ALTER TABLE canvas ADD COLUMN later TEXT NOT NULL DEFAULT 'new'
  `);

  const before = tablesOf(database);
  const journal = openSqliteJournal(database, () => "history");

  expect(await journal.commit(batch)).toMatchObject({ tag: "stored" });
  expect(tablesOf(database)).toEqual(before);
  expect(database.prepare("SELECT version, oldest FROM journal").get()).toEqual({
    version: 7,
    oldest: 6,
  });
});

test("a server stores nothing more once another process has moved the tables on", async () => {
  const { database, batch } = await opened();
  const journal = openSqliteJournal(database, () => "history");
  const clients = openSqliteClients(database);

  expect(await journal.commit(batch)).toMatchObject({ tag: "stored" });
  await journal.beginSnapshot(batch, "a", 1);

  const move = (oldest: number) => {
    database.exec(`UPDATE journal SET version = 7, oldest = ${oldest}`);
  };

  const rowsOf = (): string =>
    ["canvas", "log", "entry", "edit", "client", "snapshot", "snapshot_part"]
      .map((name) => JSON.stringify(database.prepare(`SELECT * FROM ${name}`).all()))
      .join();

  move(7);

  const before = rowsOf();
  const next = { ...batch, batchId: "next", expectedHead: batch.entries.length, edits: [] };
  const part = { canvas: "canvas", name: "a", number: 0, bytes: bytes(1) };
  const failed = { tag: "failed", reason: "unavailable" };

  expect(await journal.commit(next)).toEqual(failed);
  expect(await journal.writePart(part)).toEqual(failed);
  expect(await journal.renew(batch)).toBe("lost");
  expect(await journal.extend([batch]), "so the room ends at once").toEqual(["lost"]);
  expect(await isTaken(journal.giveBack(batch, true))).toBe(false);
  expect(await isTaken(clients.remember("canvas", "1", { id: "ann" }))).toBe(false);
  await expect(journal.claim("canvas", "here", "again")).rejects.toThrow(
    "Start the newer release again",
  );
  expect(rowsOf()).toBe(before);

  database.exec("ALTER TABLE journal ADD COLUMN later TEXT");
  move(6);
  expect(await journal.renew(batch)).toBe("held");
  expect(await journal.extend([batch])).toEqual(["held"]);
  expect(await journal.commit(next)).toMatchObject({ tag: "stored" });
});

test("the client ids of an older file are refused in the same words", async () => {
  const database = newFile()();

  startWith(database);
  database.exec(
    "DROP TABLE journal; CREATE TABLE journal (version INTEGER NOT NULL) STRICT; INSERT INTO journal VALUES (5)",
  );
  await expect(openSqliteClients(database).remember("canvas", "1", { id: "ann" })).rejects.toThrow(
    "its tables have the version 5, and this server needs 6",
  );
});

test("a change of the tables or of a format gives them a new version", async () => {
  const database = newFile()();

  startWith(database);

  const { version } = parse(
    object({ version: number() }),
    database.prepare("SELECT * FROM journal").get(),
  );

  expect(
    `${version} for ${await formatsInUse()}: ${digestOf(JSON.stringify(tablesOf(database)))}`,
  ).toBe("6 for entries of format 6 and snapshots of format 2: 9e65314d903500b8");
});

function startWith(database: DatabaseSync, platform?: string): string {
  try {
    openSqliteJournal(database, () => "history", platform === undefined ? {} : { platform });

    return "the journal starts";
  } catch (error) {
    return String(error);
  }
}

test("a new history id that a database cannot keep is refused", async () => {
  const journal = openSqliteJournal(newFile()(), () => "a\ud800");

  expect((await isTaken(journal.claim("canvas", "a", "1"))) ? "taken" : "refused").toBe("refused");
});

test.for(["WAL", "DELETE", "TRUNCATE", "PERSIST"])("a journal in mode %s starts", (mode) => {
  expect(startWith(newFile()(mode))).toBe("the journal starts");
});

test.for([
  ["WAL", "NORMAL", "synchronous is 1"],
  ["WAL", "OFF", "synchronous is 0"],
  ["DELETE", "NORMAL", "synchronous is 1"],
  ["MEMORY", "FULL", 'journal_mode is "memory"'],
  ["OFF", "FULL", 'journal_mode is "off"'],
])("a journal in mode %s with synchronous %s does not start", ([mode, synchronous, message]) => {
  const database = newFile()(mode, synchronous);

  expect(startWith(database)).toContain(message);
});

test("on macOS a journal starts only when a flush reaches the disk", () => {
  const open = newFile();
  const [safe, late] = [open(), open("WAL", "FULL", "OFF")];
  const refusal = "Turn on PRAGMA fullfsync";

  expect(startWith(late, "darwin")).toContain(refusal);
  expect(startWith(safe, "darwin")).toBe("the journal starts");
  expect(startWith(late, "linux")).toBe("the journal starts");
  expect(startWith(late), "on this machine").toContain(
    process.platform === "darwin" ? refusal : "the journal starts",
  );
});

test("an old Node hears which one it needs, and the file stays as it was", () => {
  const database = newFile()();

  const old = new Proxy(database, { get: () => undefined });

  expect(() => openSqliteJournal(old, () => "history")).toThrow(
    `needs database.limits of node:sqlite, which Node ${process.versions.node} does not have. See the engines field in the package.json of @sanguine.build/journal`,
  );
  expect(database.prepare("SELECT name FROM sqlite_schema").all()).toEqual([]);
});

test("a journal starts only when the largest entry fits in a row", async () => {
  const database = newFile()();

  database.limits.length = maxBytes.entry + 1;
  expect(startWith(database)).toContain("cannot store an entry");
  database.limits.length = maxBytes.entry + 1024;

  const journal = openSqliteJournal(database, () => "history");
  const { history, fence, head } = await takes(journal, "canvas");

  expect(
    await journal.commit({
      ...{ canvas: "canvas", log: "", history, fence, expectedHead: head, batchId: "one" },
      entries: [new Uint8Array(maxBytes.entry)],
    }),
  ).toEqual({ tag: "stored", head: 1 });
});

test("O10: a removal without edit ids fences both logs and releases the stop claim", async () => {
  const database = newFile()();
  const journal = openSqliteJournal(database, () => "history");
  const { batch } = await claimed(journal);
  const take = (attempt: string) => journal.claim(batch.canvas, "second", attempt, { tag: "stop" });
  const owner = await take("removal");

  if (owner.tag !== "claimed") {
    throw new Error("the first removal could not take the canvas");
  }

  expect((await take("other")).tag).toBe("held");
  expect((await journal.commit(batch)).tag).toBe("fenced");
  expect((await journal.commit({ ...batch, log: "page" })).tag).toBe("fenced");
  const removal = { ...batch, fence: owner.fence, edits: [], entries: [bytes(1)] };
  expect(await journal.commit(removal)).toEqual({ tag: "stored", head: 1 });
  expect(await journal.find(removal, [])).toEqual({ tag: "found", head: 1, start: 1, edits: [] });
  expect((await take("retry")).tag).toBe("claimed");
  expect((await journal.read(removal, 0)).tag).toBe("other_fence");
});
