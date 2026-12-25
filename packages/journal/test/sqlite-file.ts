import { type ChildProcess, fork } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { array, literal, number, object, parse, picklist, string, union, variant } from "valibot";

import type { Answer, Claim } from "../src/journal.ts";
import { openSqliteJournal } from "../src/sqlite.ts";
import type { Adapter, Store, Writer } from "./suite.ts";

const waitMs = 30_000;

/** What a file needs so that the journal takes it, and so that a second process waits for its turn. */
export const settings = `
  PRAGMA busy_timeout = ${waitMs};
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = FULL;
  PRAGMA fullfsync = ON;
`;

const Answers = array(
  variant("tag", [
    object({ tag: literal("stored"), head: number() }),
    object({ tag: literal("fenced"), fence: number() }),
    object({ tag: literal("conflict"), head: number() }),
    object({ tag: literal("failed"), reason: picklist(["unavailable", "too_large"]) }),
    object({ tag: literal("unknown") }),
  ]),
);

const Claimed = object({ history: string(), fence: number(), head: number() });

type Heard = ReadonlyArray<Answer> | Claim | "ready" | { endedBy: string };

const nextFrom = (child: ChildProcess): Promise<Heard> =>
  new Promise((resolve) => {
    child.once("message", (message) => {
      resolve(parse(union([literal("ready"), Answers, Claimed]), message));
    });
    child.once("exit", (code, signal) => {
      resolve({ endedBy: signal ?? `exit code ${code}` });
    });
  });

export type SqliteStore = Store & { file: string; children: Set<ChildProcess> };

async function startWriter({ file, children }: SqliteStore): Promise<Writer> {
  const child = fork(join(import.meta.dirname, "writer.ts"), [file], {
    serialization: "advanced",
  });

  children.add(child);

  if ((await nextFrom(child)) !== "ready") {
    throw new Error("the second process did not start");
  }

  return {
    claims: async (canvas) => {
      child.send({ canvas });

      const heard = await nextFrom(child);

      if (heard === "ready" || !("fence" in heard)) {
        throw new Error("the second process did not claim");
      }

      return heard;
    },
    commits: async (batches) => {
      child.send({ batches });

      const heard = await nextFrom(child);

      if (heard === "ready" || "endedBy" in heard || "fence" in heard) {
        throw new Error("the second process did not answer");
      }

      return heard;
    },
    dies: async (batch, step) => {
      child.send({ batches: [batch], step });

      const heard = await nextFrom(child);

      if (heard === "ready" || !("endedBy" in heard) || heard.endedBy !== "SIGKILL") {
        throw new Error(`the second process was not killed ${step}`);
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
