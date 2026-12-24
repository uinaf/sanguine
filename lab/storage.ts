import { DatabaseSync } from "node:sqlite";

import type { Journal } from "@sanguine.build/journal";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";
import type { Clients } from "@sanguine.build/room";

import { busyMs, writeBusyMs } from "./budget.ts";

export type Storage = { journal: Journal; clients: Clients; close: () => void };

/**
 * The journal and the client ids of the lab, in one file. After a crash, any reader may be repairing
 * the file, so opening waits for it. Later writes never wait, because that would stop the server.
 */
export function openStorage(file: string, newId: () => string): Storage {
  const database = new DatabaseSync(file);

  database.exec(`
    PRAGMA busy_timeout = ${busyMs};
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA fullfsync = ON;
    PRAGMA foreign_keys = ON;
  `);

  const journal = openSqliteJournal(database, newId);

  database.exec(`
    CREATE TABLE IF NOT EXISTS client (
      canvas TEXT NOT NULL,
      id TEXT NOT NULL,
      PRIMARY KEY (canvas, id)
    ) STRICT;
    PRAGMA busy_timeout = ${writeBusyMs};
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
    close: () => {
      database.close();
    },
  };
}
