import type { DatabaseSync } from "node:sqlite";

import { maxBytes } from "@sanguine.build/proto/v1";
import { is, literal, number, object, parse, string } from "valibot";

import { fileSpace, rowBytes } from "./budget.ts";
import type { ClaimingJournal, ClientIds, Snapshots } from "./journal.ts";
import { type Database, keepFree, type NotStored } from "./sqlite-database.ts";
import { openClients, openJournal } from "./sqlite-statements.ts";

const fullSync = 2;
const noSpace = 13;
const tooBig = 18;
const journalModes = new Set(["wal", "delete", "truncate", "persist"]);

function requireDurable(database: DatabaseSync, platform: string): void {
  const { synchronous } = parse(
    object({ synchronous: number() }),
    database.prepare("PRAGMA synchronous").get(),
  );

  const { journal_mode: mode } = parse(
    object({ journal_mode: string() }),
    database.prepare("PRAGMA journal_mode").get(),
  );

  if (synchronous < fullSync) {
    throw new Error(
      `SQLite may confirm before the disk has the data: synchronous is ${synchronous}, and it must be FULL (${fullSync}) or more`,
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

function requireLimits(database: Partial<Pick<DatabaseSync, "limits">>): void {
  if (database.limits === undefined) {
    throw new Error(
      `the journal needs Node 24.15 or newer, but not 25.0 to 25.7. This is Node ${process.versions.node}`,
    );
  }
}

const FromSqlite = object({ errcode: number() });
const NoSpace = object({ errcode: literal(noSpace) });

const reasons = new Map<number, "too_large" | "full">([
  [tooBig, "too_large"],
  [noSpace, "full"],
]);

function databaseOf(database: DatabaseSync, freeBytes: () => number): Database {
  function inOneWrite<Done>(work: () => Done): Done | NotStored {
    let done: Done;

    try {
      database.exec("BEGIN IMMEDIATE");

      done = work();
    } catch (error) {
      if (database.isTransaction) {
        database.exec("ROLLBACK");
      }

      const reason = is(FromSqlite, error) ? reasons.get(error.errcode) : undefined;

      return { tag: "failed", reason: reason ?? "unavailable" };
    }

    try {
      database.exec("COMMIT");
    } catch (error) {
      if (database.isTransaction) {
        database.exec("ROLLBACK");
      }

      return is(NoSpace, error) ? { tag: "unknown", reason: "full" } : { tag: "unknown" };
    }

    return done;
  }

  function inTransaction<Done>(work: () => Done): Done {
    database.exec("BEGIN IMMEDIATE");

    try {
      const done = work();

      database.exec("COMMIT");

      return done;
    } finally {
      if (database.isTransaction) {
        database.exec("ROLLBACK");
      }
    }
  }

  function inOneMoment<Done>(work: () => Done): Done {
    database.exec("BEGIN");

    try {
      return work();
    } finally {
      if (database.isTransaction) {
        database.exec("ROLLBACK");
      }
    }
  }

  return {
    prepare: (sql) => database.prepare(sql),
    exec: (sql) => {
      database.exec(sql);
    },
    ...{ inOneWrite, inTransaction, inOneMoment },
    hasSpaceFor: keepFree(freeBytes, fileSpace.reserveBytes),
  };
}

export type SqliteHost = {
  readonly platform?: string;
  /**
   * How much the disk of the file has left. While that is less than 32 MiB, a save is `failed` with
   * `full`. Without it, saving goes on until SQLite itself finds no space, and then a claim finds none
   * either.
   */
  readonly freeBytes?: () => number;
};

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
  { platform = process.platform, freeBytes = () => Infinity }: SqliteHost = {},
): ClaimingJournal & Snapshots => {
  requireLimits(database);
  requireDurable(database, platform);

  return openJournal(databaseOf(database, freeBytes), newHistory);
};

/** The client ids in the file of a journal that is open. */
export const openSqliteClients = (
  database: DatabaseSync,
  { freeBytes = () => Infinity }: Pick<SqliteHost, "freeBytes"> = {},
): ClientIds => openClients(databaseOf(database, freeBytes));
