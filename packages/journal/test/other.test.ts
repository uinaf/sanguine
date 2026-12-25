import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import "../../core/test/whole.ts";
import type { Journal } from "../src/journal.ts";
import { openSqliteJournal } from "../src/sqlite.ts";
import { settings } from "./sqlite-file.ts";
import { type Adapter, type LeftOut, type Store, testJournal } from "./suite.ts";

const outside = (fence: number): number => fence * 10 + 7;
const inside = (fence: number): number => (fence - 7) / 10;

function openStrange(database: DatabaseSync): Journal {
  const { claim, commit, read } = openSqliteJournal(database, () => crypto.randomUUID());

  return {
    claim: async (canvas) => {
      const { fence, ...rest } = await claim(canvas);

      return { ...rest, fence: outside(fence) };
    },
    commit: async (batch) => {
      const answer = await commit({ ...batch, fence: inside(batch.fence) });

      return answer.tag === "fenced" ? { tag: "fenced", fence: outside(answer.fence) } : answer;
    },
    read: async (canvas, history, after) => {
      const reading = await read(canvas, history, after).catch(() => {
        throw new Error("another text");
      });

      return reading.tag === "entries"
        ? {
            tag: "entries",
            entries: reading.entries.map(({ position, entry }) => ({
              position,
              entry: Buffer.from(entry),
            })),
          }
        : reading;
    },
  };
}

const alone: LeftOut = {
  leftOut: "only one process can reach this store",
  tell: (line) => {
    process.stdout.write(line);
  },
};

const strange: Adapter<Store> = {
  newStore: async () => {
    const folder = mkdtempSync(join(tmpdir(), "sanguine-strange-"));
    const databases = new Map<string, DatabaseSync>();

    return {
      open: async (canvas) => {
        const database = new DatabaseSync(join(folder, `${databases.size}.db`));

        databases.set(canvas, database);
        database.exec(settings);

        return openStrange(database);
      },
      close: async () => {
        for (const database of databases.values()) {
          database.close();
        }

        rmSync(folder, { recursive: true, force: true });
      },
    };
  },
  secondProcess: alone,
  damage: alone,
};

testJournal(strange);
