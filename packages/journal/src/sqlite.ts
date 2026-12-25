import type { DatabaseSync } from "node:sqlite";

import { maxBytes } from "@sanguine.build/proto/v1";
import {
  array,
  type InferOutput,
  instance,
  is,
  literal,
  nullable,
  number,
  object,
  optional,
  parse,
  parseJson,
  pipe,
  string,
} from "valibot";

import { partBytes, rowBytes } from "./budget.ts";
import type {
  Answer,
  Batch,
  Claim,
  EditId,
  Elsewhere,
  Finding,
  Journal,
  Known,
  Owner,
  Place,
  Reading,
  SnapshotPlace,
  Snapshots,
} from "./journal.ts";
import { checkNames, checkSnapshotNames, requireName } from "./names.ts";
import { openSnapshots, snapshotTables } from "./sqlite-snapshots.ts";

const full = 2;
const tooBig = 18;
const journalModes = new Set(["wal", "delete", "truncate", "persist"]);

const Canvas = object({
  history: string(),
  fence: number(),
  earlier: pipe(string(), parseJson(), array(object({ history: string(), backTo: number() }))),
});

const Claimed = object({ ...Canvas.entries, head: number() });

const Log = object({ head: number(), batch: string() });

const Row = object({ position: number(), entry: instance(Uint8Array) });

const First = object({ position: nullable(number()) });

const Stored = object({ position: number(), digest: instance(Uint8Array) });

type NotStored = Extract<Answer, { tag: "failed" | "unknown" }>;

type NotDone = NotStored | Extract<Answer, { tag: "fenced" }>;

type Canvas = InferOutput<typeof Canvas>;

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

const version = 2;

const tables = `
  CREATE TABLE journal (version INTEGER NOT NULL) STRICT;
  INSERT INTO journal (version) VALUES (${version});
  CREATE TABLE canvas (
    id TEXT PRIMARY KEY,
    history TEXT NOT NULL,
    fence INTEGER NOT NULL,
    earlier TEXT NOT NULL DEFAULT '[]'
  ) STRICT;
  CREATE TABLE log (
    canvas TEXT NOT NULL REFERENCES canvas (id),
    log TEXT NOT NULL,
    head INTEGER NOT NULL,
    batch TEXT NOT NULL,
    PRIMARY KEY (canvas, log)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE entry (
    canvas TEXT NOT NULL REFERENCES canvas (id),
    log TEXT NOT NULL,
    position INTEGER NOT NULL,
    entry BLOB NOT NULL,
    PRIMARY KEY (canvas, log, position)
  ) STRICT;
  CREATE TABLE edit (
    canvas TEXT NOT NULL REFERENCES canvas (id),
    log TEXT NOT NULL,
    made_at INTEGER NOT NULL,
    random BLOB NOT NULL,
    position INTEGER NOT NULL,
    digest BLOB NOT NULL,
    PRIMARY KEY (canvas, log, made_at, random)
  ) STRICT, WITHOUT ROWID;
  ${snapshotTables}
`;

function versionIn(database: DatabaseSync): number | "none" | undefined {
  const names = parse(
    array(object({ name: string() })),
    database
      .prepare(
        "SELECT name FROM sqlite_schema WHERE name IN ('journal', 'canvas', 'log', 'entry', 'edit')",
      )
      .all(),
  );

  if (!names.some(({ name }) => name === "journal")) {
    return names.length === 0 ? undefined : "none";
  }

  const row = database.prepare("SELECT version FROM journal").get();

  return parse(optional(object({ version: number() })), row)?.version ?? "none";
}

function requireTables(database: DatabaseSync): void {
  if (versionIn(database) === undefined) {
    database.exec("BEGIN IMMEDIATE");

    try {
      if (versionIn(database) === undefined) {
        database.exec(tables);
      }

      database.exec("COMMIT");
    } finally {
      if (database.isTransaction) {
        database.exec("ROLLBACK");
      }
    }
  }

  const present = versionIn(database);

  if (present !== version) {
    throw new Error(
      present !== undefined && present !== "none" && present > version
        ? `the tables of the journal in this file have the version ${present}, and this server needs ${version}. Nothing was changed`
        : "this file is from an older version, and nothing was changed in it. Move it away to start with a new one, or go on with the older version",
    );
  }
}

const TooBig = object({ errcode: literal(tooBig) });

const owns = (canvas: Canvas | undefined, { history, fence }: Owner): boolean =>
  canvas?.history === history && canvas.fence === fence;

const hasTwice = (ids: ReadonlyArray<EditId>): boolean =>
  new Set(ids.map(({ madeAt, random }) => `${madeAt} ${random.join()}`)).size < ids.length;

function openFile(
  database: DatabaseSync,
  newHistory: () => string,
  platform: string,
): Journal & Snapshots {
  requireDurable(database, platform);
  requireTables(database);

  const find = database.prepare("SELECT history, fence, earlier FROM canvas WHERE id = ?");
  const findLog = database.prepare("SELECT head, batch FROM log WHERE canvas = ? AND log = ?");

  const claim = database.prepare(`
    INSERT INTO canvas (id, history, fence) VALUES (?, ?, 1)
    ON CONFLICT (id) DO UPDATE SET fence = fence + 1
    RETURNING history, fence, earlier,
      coalesce((SELECT head FROM log WHERE log.canvas = canvas.id AND log.log = ''), 0) AS head
  `);

  const insert = database.prepare(
    "INSERT INTO entry (canvas, log, position, entry) VALUES (?, ?, ?, ?)",
  );

  const insertEdit = database.prepare(
    "INSERT INTO edit (canvas, log, made_at, random, position, digest) VALUES (?, ?, ?, ?, ?, ?)",
  );

  const findEdit = database.prepare(
    "SELECT position, digest FROM edit WHERE canvas = ? AND log = ? AND made_at = ? AND random = ?",
  );

  const move = database.prepare(`
    INSERT INTO log (canvas, log, head, batch) VALUES (?, ?, ?, ?)
    ON CONFLICT (canvas, log) DO UPDATE SET head = excluded.head, batch = excluded.batch
  `);

  const list = database.prepare(
    "SELECT position, entry FROM entry WHERE canvas = ? AND log = ? AND position > ? ORDER BY position",
  );

  const findFirst = database.prepare(
    "SELECT min(position) AS position FROM entry WHERE canvas = ? AND log = ?",
  );

  const canvasOf = (id: string): Canvas | undefined => parse(optional(Canvas), find.get(id));

  const placesOf = (
    { canvas, log }: Pick<Place, "canvas" | "log">,
    ids: ReadonlyArray<EditId>,
  ): Array<Known | undefined> =>
    ids.map(({ madeAt, random }) =>
      parse(optional(Stored), findEdit.get(canvas, log, madeAt, random)),
    );

  const logOf = ({ canvas, log }: Pick<Place, "canvas" | "log">) =>
    parse(optional(Log), findLog.get(canvas, log));

  function inOneWrite<Done>(work: () => Done): Done | NotStored {
    let done: Done;

    try {
      database.exec("BEGIN IMMEDIATE");

      done = work();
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

  const asOwner = <Done>(owner: Owner, work: () => Done): Done | NotDone =>
    inOneWrite((): Done | NotDone => {
      const canvas = canvasOf(owner.canvas);

      return owns(canvas, owner) ? work() : { tag: "fenced", fence: canvas?.fence ?? 0 };
    });

  const commit = (batch: Batch): Answer =>
    asOwner(batch, (): Answer => {
      const log = logOf(batch);

      if (log?.batch === batch.batchId) {
        return { tag: "stored", head: log.head };
      }

      if ((log?.head ?? 0) !== batch.expectedHead) {
        return { tag: "conflict", head: log?.head ?? 0 };
      }

      const edits = batch.edits ?? [];
      const places = placesOf(batch, edits);

      if (places.some((place) => place !== undefined) || hasTwice(edits)) {
        return { tag: "known", edits: places };
      }

      const head = batch.expectedHead + batch.entries.length;

      for (const [index, entry] of batch.entries.entries()) {
        insert.run(batch.canvas, batch.log, batch.expectedHead + index + 1, entry);
      }

      for (const { madeAt, random, position, digest } of edits) {
        insertEdit.run(batch.canvas, batch.log, madeAt, random, position, digest);
      }

      move.run(batch.canvas, batch.log, head, batch.batchId);

      return { tag: "stored", head };
    });

  function inPlace<Done>(
    { canvas: id, history, fence }: SnapshotPlace,
    work: () => Done,
  ): Done | Elsewhere {
    database.exec("BEGIN");

    try {
      const canvas = canvasOf(id);

      if (canvas === undefined) {
        throw new Error(`nobody has claimed the canvas "${id}"`);
      }

      if (canvas.history !== history) {
        return {
          tag: "restored",
          history: canvas.history,
          earlier: canvas.earlier.map((past) => past.history),
        };
      }

      return fence === undefined || canvas.fence === fence
        ? work()
        : { tag: "other_fence", fence: canvas.fence };
    } finally {
      if (database.isTransaction) {
        database.exec("ROLLBACK");
      }
    }
  }

  const startOf = (from: Pick<Place, "canvas" | "log">, head: number): number =>
    parse(First, findFirst.get(from.canvas, from.log)).position ?? head + 1;

  const findEdits = (from: Place, ids: ReadonlyArray<EditId>): Finding =>
    inPlace(from, () => {
      const head = logOf(from)?.head ?? 0;

      return { tag: "found", head, start: startOf(from, head), edits: placesOf(from, ids) };
    });

  const read = (from: Place, after: number): Reading =>
    inPlace(from, (): Reading => {
      const { canvas, log } = from;
      const head = logOf(from)?.head ?? 0;
      const start = startOf(from, head);

      if (start > after + 1 && start <= head) {
        return { tag: "starts_at", position: start };
      }

      const entries: Array<InferOutput<typeof Row>> = [];
      let last = after;
      let size = 0;

      for (const row of list.iterate(canvas, log, after)) {
        const { position, entry } = parse(Row, row);

        if (position !== last + 1 || position > head) {
          throw new Error(`the log "${log}" of "${canvas}" has a gap after position ${last}`);
        }

        entries.push({ position, entry });
        last = position;
        size += entry.length;

        if (size >= partBytes) {
          break;
        }
      }

      if (last === after && after < head) {
        throw new Error(
          `the log "${log}" of "${canvas}" ends at ${after}, and its head is ${head}`,
        );
      }

      return { tag: "entries", head, entries };
    });

  const rangeOf = (canvas: string) => {
    const log = { canvas, log: "" };
    const head = logOf(log)?.head ?? 0;

    return { head, start: startOf(log, head) };
  };

  return {
    ...openSnapshots(database, { inOneWrite, asOwner, inPlace, rangeOf }),
    claim: async (canvas): Promise<Claim> => parse(Claimed, claim.get(canvas, newHistory())),
    commit: async (batch) => commit(batch),
    read: async (from, after) => read(from, after),
    find: async (from, ids) => findEdits(from, ids),
    renew: async (owner) => (owns(canvasOf(owner.canvas), owner) ? "held" : "lost"),
  };
}

function requireLimits(database: Partial<Pick<DatabaseSync, "limits">>): void {
  if (database.limits === undefined) {
    throw new Error(
      `the journal needs Node 24.15 or newer, but not 25.0 to 25.7. This is Node ${process.versions.node}`,
    );
  }
}

/**
 * Creates its tables in this file when they are not there. The file is for the journal alone.
 *
 * It refuses an old Node, a file whose tables have another version or none, and a database that may
 * confirm before the disk has the data (J6): `synchronous` has to be FULL or more, `fullfsync` has to
 * be on under macOS, and `journal_mode` has to be WAL, DELETE, TRUNCATE or PERSIST. It also refuses a
 * limit for a row that is too small for the largest entry.
 */
export const openSqliteJournal = (
  database: DatabaseSync,
  newHistory: () => string,
  platform: string = process.platform,
): Journal & Snapshots => {
  requireLimits(database);

  const file = openFile(database, () => requireName(newHistory()), platform);

  return { ...checkNames(file), ...checkSnapshotNames(file) };
};
