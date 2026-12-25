import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { openSqliteClients, openSqliteJournal } from "../src/sqlite.ts";
import { patience } from "./budget.ts";
import { startProcess } from "./second-process.ts";
import type { SnapshotAdapter, SnapshotJournal } from "./snapshot-suite.ts";
import type { Adapter, Store, Writer } from "../../testing/src/suite.ts";

/** What a file needs so that the journal takes it, and so that a second process waits for its turn. */
export const settings = `
  PRAGMA busy_timeout = ${patience.lockMs};
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = FULL;
  PRAGMA fullfsync = ON;
`;

export type SqliteStore = Omit<Store, "open"> & {
  open: (canvas: string) => Promise<SnapshotJournal>;
  file: string;
  children: Set<ChildProcess>;
};

async function startWriter({ file, children }: SqliteStore): Promise<Writer> {
  const { claims, commits, endsAt } = await startProcess("writer.ts", [file], children);

  return {
    ...{ claims, commits },
    dies: async (batch, step) => {
      const end = await endsAt(batch, step);

      if (end !== "SIGKILL") {
        throw new Error(`the second process was not killed ${step}, but ended by ${end}`);
      }
    },
  };
}

const changing =
  (file: string) =>
  (sql: string, ...values: Array<string | number | Uint8Array>): void => {
    const database = new DatabaseSync(file);

    try {
      database.exec(settings);
      database.prepare(sql).run(...values);
    } finally {
      database.close();
    }
  };

/** One file for all canvases of a store. */
export const sqliteFile: Adapter<SqliteStore> & SnapshotAdapter<SqliteStore> = {
  newStore: async () => {
    const folder = mkdtempSync(join(tmpdir(), "sanguine-journal-"));
    const file = join(folder, "canvas.db");
    const database = new DatabaseSync(file);
    const children = new Set<ChildProcess>();

    database.exec(settings);

    const journal = openSqliteJournal(database, () => "history");

    return {
      ...{ file, children },
      open: async () => journal,
      clients: async () => openSqliteClients(database),
      close: async () => {
        for (const child of children) {
          child.kill("SIGKILL");
        }

        database.close();
        rmSync(folder, { recursive: true, force: true });
      },
    };
  },
  secondProcess: startWriter,
  damage: ({ file }) => {
    const change = changing(file);

    return {
      loses: async ({ canvas, log }, position) => {
        change(
          "DELETE FROM entry WHERE canvas = ? AND log = ? AND position = ?",
          ...[canvas, log, position],
        );
      },
      gets: async ({ canvas, log }, position, entry) => {
        change(
          "INSERT INTO entry (canvas, log, position, entry) VALUES (?, ?, ?, ?)",
          ...[canvas, log, position, entry],
        );
      },
      losesPart: async (...part) => {
        change("DELETE FROM snapshot_part WHERE canvas = ? AND name = ? AND number = ?", ...part);
      },
      changesPart: async (canvas, name, number, bytes) => {
        change(
          "UPDATE snapshot_part SET bytes = ? WHERE canvas = ? AND name = ? AND number = ?",
          ...[bytes, canvas, name, number],
        );
      },
      copiesPart: async (canvas, { from, to }) => {
        change(
          `UPDATE snapshot_part SET (bytes, digest) = (
            SELECT bytes, digest FROM snapshot_part WHERE canvas = ? AND name = ? AND number = ?
          ) WHERE canvas = ? AND name = ? AND number = ?`,
          ...[canvas, ...from, canvas, ...to],
        );
      },
    };
  },
  time:
    ({ file }) =>
    async (canvas, ms) => {
      changing(file)("UPDATE canvas SET extended = extended - ? WHERE id = ?", ms, canvas);
    },
  restore:
    ({ file }) =>
    async (canvas, history, backTo) => {
      changing(file)(
        `UPDATE canvas SET history = ?, extended = NULL, for_stop = 0,
          earlier = json_insert(earlier, '$[#]', json_object('history', history, 'backTo', ?))
        WHERE id = ?`,
        ...[history, backTo, canvas],
      );
    },
};
