import { randomUUID } from "node:crypto";
import { mkdirSync, statfsSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { ClaimingJournal, Snapshots } from "@sanguine.build/journal";
import {
  openPostgresClients,
  openPostgresJournal,
  type PostgresPool,
} from "@sanguine.build/journal/postgres";
import { openSqliteClients, openSqliteJournal } from "@sanguine.build/journal/sqlite";
import type { Clients } from "@sanguine.build/room";
import { array, is, object, picklist, string } from "valibot";

import { busyMs } from "./budget.ts";
import { Refusal } from "./refusal.ts";

const Busy = object({ errcode: picklist([5, 261, 517]) });

const NoAddress = object({
  cause: object({ errors: array(object({ message: string() })) }),
});

/**
 * Where canvases are saved. A file belongs to one process alone. On Postgres, run only one server: while
 * it has a canvas, that canvas does not open on a second one (#76). Whoever gives a pool also ends it,
 * after the server.
 */
export type Place = { readonly file: string } | { readonly postgres: PostgresPool };

export type Storage = Disposable & {
  readonly journal: ClaimingJournal & Snapshots;
  readonly clients: Clients;
  /** Whether no other server can have a canvas, because this one has locked the file. */
  readonly isAlone: boolean;
  /** Both are `Infinity` for a database that is another program, and for a file system that does not say. */
  readonly disk: { readonly sizeBytes: number; readonly freeBytes: () => number };
};

function diskOf(file: string): Storage["disk"] {
  const ask = () => {
    try {
      const { bavail, bsize, blocks } = statfsSync(dirname(file));

      return blocks === 0 ? undefined : { size: blocks * bsize, free: bavail * bsize };
    } catch {
      return undefined;
    }
  };

  return {
    sizeBytes: ask()?.size ?? Infinity,
    freeBytes: () => ask()?.free ?? Infinity,
  };
}

function prepare(
  database: DatabaseSync,
  freeBytes: () => number,
): Pick<Storage, "journal" | "clients"> {
  database.exec(`
    PRAGMA busy_timeout = ${busyMs};
    PRAGMA locking_mode = EXCLUSIVE;
    PRAGMA synchronous = FULL;
    PRAGMA fullfsync = ON;
    PRAGMA foreign_keys = ON;
  `);

  const journal = openSqliteJournal(database, randomUUID, process.platform, freeBytes);

  database.exec("PRAGMA journal_mode = WAL");

  return { journal, clients: openSqliteClients(database, freeBytes) };
}

function openFile(file: string): Storage {
  const opened = new DisposableStack();

  try {
    mkdirSync(dirname(file), { recursive: true });

    const disk = diskOf(file);

    const database = opened.adopt(new DatabaseSync(file), (each) => {
      each.close();
    });

    return {
      ...prepare(database, disk.freeBytes),
      disk,
      isAlone: true,
      [Symbol.dispose]: () => {
        opened.dispose();
      },
    };
  } catch (error) {
    opened.dispose();

    if (is(Busy, error)) {
      throw new Refusal(
        `Another program has ${file} open. Stop it first, or choose another file with the option "file".`,
        { cause: error },
      );
    }

    throw new Refusal(
      `${file} does not open: ${Error.isError(error) ? error.message : String(error)}.`,
      { cause: error },
    );
  }
}

async function openPostgres(
  pool: PostgresPool,
  report: (problem: Error) => void,
): Promise<Storage> {
  try {
    return {
      journal: await openPostgresJournal(pool, randomUUID, report),
      clients: openPostgresClients(pool),
      isAlone: false,
      disk: { sizeBytes: Infinity, freeBytes: () => Infinity },
      [Symbol.dispose]: () => {},
    };
  } catch (error) {
    const reasons = is(NoAddress, error) ? error.cause.errors : [error];

    const words = reasons.map((each) => (Error.isError(each) ? each.message : String(each)));

    throw new Refusal(`Postgres does not open: ${words.join(", ")}.`, { cause: error });
  }
}

export const openStorage = async (
  place: Place,
  report: (problem: Error) => void,
): Promise<Storage> =>
  "postgres" in place ? openPostgres(place.postgres, report) : openFile(place.file);
