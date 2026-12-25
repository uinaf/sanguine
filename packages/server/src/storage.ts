import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Journal, Snapshots } from "@sanguine.build/journal";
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
 * Where canvases are saved. A file belongs to one process alone. On Postgres, run only one server: a
 * second one takes each canvas away from the first (#38). Whoever gives a pool also ends it, after
 * the server.
 */
export type Place = { readonly file: string } | { readonly postgres: PostgresPool };

export type Storage = Disposable & {
  readonly journal: Journal & Snapshots;
  readonly clients: Clients;
};

function prepare(database: DatabaseSync): Pick<Storage, "journal" | "clients"> {
  database.exec(`
    PRAGMA busy_timeout = ${busyMs};
    PRAGMA locking_mode = EXCLUSIVE;
    PRAGMA synchronous = FULL;
    PRAGMA fullfsync = ON;
    PRAGMA foreign_keys = ON;
  `);

  const journal = openSqliteJournal(database, randomUUID);

  database.exec("PRAGMA journal_mode = WAL");

  return { journal, clients: openSqliteClients(database) };
}

function openFile(file: string): Storage {
  const opened = new DisposableStack();

  try {
    mkdirSync(dirname(file), { recursive: true });

    const database = opened.adopt(new DatabaseSync(file), (each) => {
      each.close();
    });

    return {
      ...prepare(database),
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
