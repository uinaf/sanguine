import { DatabaseSync } from "node:sqlite";

import type { Journal, Snapshots } from "@sanguine.build/journal";
import { openSqliteClients, openSqliteJournal } from "@sanguine.build/journal/sqlite";
import type { Clients } from "@sanguine.build/room";

import { busyMs, writeBusyMs } from "./budget.ts";

export type Storage = { journal: Journal & Snapshots; clients: Clients; close: () => void };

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
  const clients = openSqliteClients(database);

  database.exec(`PRAGMA busy_timeout = ${writeBusyMs}`);

  return {
    journal,
    clients,
    close: () => {
      database.close();
    },
  };
}
