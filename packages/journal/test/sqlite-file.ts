import type { ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { openSqliteJournal } from "../src/sqlite.ts";
import { startProcess } from "./second-process.ts";
import type { Adapter, Store, Writer } from "./suite.ts";

const waitMs = 30_000;

/** What a file needs so that the journal takes it, and so that a second process waits for its turn. */
export const settings = `
  PRAGMA busy_timeout = ${waitMs};
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = FULL;
  PRAGMA fullfsync = ON;
`;

export type SqliteStore = Store & { file: string; children: Set<ChildProcess> };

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

/** One file for all canvases of a store. */
export const sqliteFile: Adapter<SqliteStore> = {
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
    const change = (sql: string, ...values: Array<string | number | Uint8Array>): void => {
      const database = new DatabaseSync(file);

      try {
        database.exec(settings);
        database.prepare(sql).run(...values);
      } finally {
        database.close();
      }
    };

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
    };
  },
};
