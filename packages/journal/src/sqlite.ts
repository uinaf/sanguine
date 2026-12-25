import type { DatabaseSync } from "node:sqlite";

import { maxBytes } from "@sanguine.build/proto/v1";
import {
  array,
  instance,
  is,
  literal,
  nullable,
  number,
  object,
  optional,
  parse,
  string,
} from "valibot";

import { rowBytes } from "./budget.ts";
import type {
  Answer,
  Batch,
  Claim,
  EditId,
  Finding,
  Journal,
  Owner,
  Reading,
} from "./journal.ts";

const full = 2;
const tooBig = 18;
const journalModes = new Set(["wal", "delete", "truncate", "persist"]);

const Canvas = object({
  history: string(),
  fence: number(),
  head: number(),
  batch: nullable(string()),
});

const Rows = array(object({ position: number(), entry: instance(Uint8Array) }));

const Known = object({ position: number(), digest: instance(Uint8Array) });

type NotDone = Exclude<Answer, { tag: "stored" | "conflict" }>;

type Canvas = { history: string; fence: number; head: number; batch: string | null };

function requireDurable(database: DatabaseSync, platform: string): void {
  const { synchronous } = parse(
    object({ synchronous: number() }),
    database.prepare("PRAGMA synchronous").get(),
  );

  const { journal_mode: mode } = parse(
    object({ journal_mode: string() }),
    database.prepare("PRAGMA journal_mode").get(),
  );

  if (synchronous < full) {
    throw new Error(
      `SQLite may confirm before the disk has the data: synchronous is ${synchronous}, and it must be FULL (${full}) or more`,
    );
  }

  const { fullfsync } = parse(
    object({ fullfsync: number() }),
    database.prepare("PRAGMA fullfsync").get(),
  );

  if (platform === "darwin" && fullfsync === 0) {
    throw new Error(
      "SQLite may confirm before the disk has the data: on macOS a flush can stop in the cache of the drive. Turn on PRAGMA fullfsync",
    );
  }

  if (!journalModes.has(mode)) {
    throw new Error(
      `SQLite may lose a saved entry: journal_mode is "${mode}", and it must be one of ${[...journalModes].join(", ")}`,
    );
  }

  if (database.limits.length < maxBytes.entry + rowBytes) {
    throw new Error(
      `SQLite cannot store an entry of ${maxBytes.entry} bytes: its limit for a row is ${database.limits.length}`,
    );
  }
}

const TooBig = object({ errcode: literal(tooBig) });

const owns = (canvas: Canvas | undefined, { history, fence }: Owner): boolean =>
  canvas?.history === history && canvas.fence === fence;

/** Refuses a database that may confirm before the disk has the data (J6). */
export function openSqliteJournal(
  database: DatabaseSync,
  newHistory: () => string,
  platform: string = process.platform,
): Journal {
  requireDurable(database, platform);
  database.exec(`
    CREATE TABLE IF NOT EXISTS canvas (
      id TEXT PRIMARY KEY,
      history TEXT NOT NULL,
      fence INTEGER NOT NULL,
      head INTEGER NOT NULL,
      batch TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS entry (
      canvas TEXT NOT NULL REFERENCES canvas (id),
      position INTEGER NOT NULL,
      entry BLOB NOT NULL,
      PRIMARY KEY (canvas, position)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS edit (
      canvas TEXT NOT NULL REFERENCES canvas (id),
      made_at INTEGER NOT NULL,
      random BLOB NOT NULL,
      position INTEGER NOT NULL,
      digest BLOB NOT NULL,
      PRIMARY KEY (canvas, made_at, random)
    ) STRICT, WITHOUT ROWID;
  `);

  const find = database.prepare("SELECT history, fence, head, batch FROM canvas WHERE id = ?");

  const claim = database.prepare(`
    INSERT INTO canvas (id, history, fence, head) VALUES (?, ?, 1, 0)
    ON CONFLICT (id) DO UPDATE SET fence = fence + 1
    RETURNING history, fence, head, batch
  `);

  const insert = database.prepare("INSERT INTO entry (canvas, position, entry) VALUES (?, ?, ?)");

  const insertEdit = database.prepare(
    "INSERT INTO edit (canvas, made_at, random, position, digest) VALUES (?, ?, ?, ?, ?)",
  );

  const findEdit = database.prepare(
    "SELECT position, digest FROM edit WHERE canvas = ? AND made_at = ? AND random = ?",
  );

  const move = database.prepare("UPDATE canvas SET head = ?, batch = ? WHERE id = ?");

  const list = database.prepare(
    "SELECT position, entry FROM entry WHERE canvas = ? AND position > ? ORDER BY position",
  );

  const canvasOf = (id: string): Canvas | undefined => parse(optional(Canvas), find.get(id));

  function asOwner<Done>(owner: Owner, work: (canvas: Canvas) => Done): Done | NotDone {
    let done: Done | NotDone;

    try {
      database.exec("BEGIN IMMEDIATE");

      const canvas = canvasOf(owner.canvas);

      done =
        canvas !== undefined && owns(canvas, owner)
          ? work(canvas)
          : { tag: "fenced", fence: canvas?.fence ?? 0 };
    } catch (error) {
      if (database.isTransaction) {
        database.exec("ROLLBACK");
      }

      return { tag: "failed", reason: is(TooBig, error) ? "too_large" : "unavailable" };
    }

    try {
      database.exec("COMMIT");
    } catch {
      if (database.isTransaction) {
        database.exec("ROLLBACK");
      }

      return { tag: "unknown" };
    }

    return done;
  }

  const commit = (batch: Batch): Answer =>
    asOwner(batch, (canvas): Answer => {
      if (canvas.batch === batch.batchId) {
        return { tag: "stored", head: canvas.head };
      }

      if (canvas.head !== batch.expectedHead) {
        return { tag: "conflict", head: canvas.head };
      }

      const head = batch.expectedHead + batch.entries.length;

      for (const [index, entry] of batch.entries.entries()) {
        insert.run(batch.canvas, batch.expectedHead + index + 1, entry);
      }

      for (const { madeAt, random, position, digest } of batch.edits ?? []) {
        insertEdit.run(batch.canvas, madeAt, random, position, digest);
      }

      move.run(head, batch.batchId, batch.canvas);

      return { tag: "stored", head };
    });

  function claimedCanvas(id: string): Canvas {
    const canvas = canvasOf(id);

    if (canvas === undefined) {
      throw new Error(`nobody has claimed the canvas "${id}"`);
    }

    return canvas;
  }

  function inOneSnapshot<Done>(work: () => Done): Done {
    database.exec("BEGIN");

    try {
      return work();
    } finally {
      if (database.isTransaction) {
        database.exec("ROLLBACK");
      }
    }
  }

  const findEdits = (id: string, history: string, ids: ReadonlyArray<EditId>): Finding =>
    inOneSnapshot(() => {
      const canvas = claimedCanvas(id);

      if (canvas.history !== history) {
        return { tag: "restored", history: canvas.history };
      }

      return {
        tag: "found",
        edits: ids.map(({ madeAt, random }) =>
          parse(optional(Known), findEdit.get(id, madeAt, random)),
        ),
      };
    });

  function read(id: string, history: string, after: number): Reading {
    const canvas = claimedCanvas(id);

    if (canvas.history !== history) {
      return { tag: "restored", history: canvas.history };
    }

    const entries = parse(Rows, list.all(id, after));
    const [first] = entries;

    if (first !== undefined && first.position !== after + 1) {
      return { tag: "starts_at", position: first.position };
    }

    const isWhole =
      entries.length === Math.max(0, canvas.head - after) &&
      entries.every(({ position }, index) => position === after + index + 1);

    if (!isWhole) {
      throw new Error(`the log of "${id}" has a gap after position ${after}`);
    }

    return { tag: "entries", entries };
  }

  return {
    claim: async (canvas): Promise<Claim> => {
      const { history, fence, head } = parse(Canvas, claim.get(canvas, newHistory()));

      return { history, fence, head };
    },
    commit: async (batch) => commit(batch),
    read: async (canvas, history, after) => read(canvas, history, after),
    find: async (canvas, history, ids) => findEdits(canvas, history, ids),
    renew: async (owner) => (owns(canvasOf(owner.canvas), owner) ? "held" : "lost"),
  };
}
