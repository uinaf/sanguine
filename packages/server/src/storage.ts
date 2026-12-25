import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Journal } from "@sanguine.build/journal";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";
import type { Clients } from "@sanguine.build/room";
import { is, object, picklist } from "valibot";

import { busyMs } from "./budget.ts";
import { Refusal } from "./refusal.ts";

const Busy = object({ errcode: picklist([5, 261, 517]) });

export type Storage = Disposable & { readonly journal: Journal; readonly clients: Clients };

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
  database.exec(`
    CREATE TABLE IF NOT EXISTS client (
      canvas TEXT NOT NULL,
      id TEXT NOT NULL,
      PRIMARY KEY (canvas, id)
    ) STRICT;
  `);

  const remember = database.prepare("INSERT OR IGNORE INTO client (canvas, id) VALUES (?, ?)");
  const find = database.prepare("SELECT id FROM client WHERE canvas = ? AND id = ?");

  return {
    journal,
    clients: {
      remember: async (canvas, client) => {
        remember.run(canvas, client);
      },
      knows: async (canvas, client) => find.get(canvas, client) !== undefined,
    },
  };
}

/**
 * Opens the file for this process alone, until the process ends. Nothing gives a canvas to one of two
 * servers yet (#38), so a second one would take it away from the first.
 */
export function openStorage(file: string): Storage {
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
