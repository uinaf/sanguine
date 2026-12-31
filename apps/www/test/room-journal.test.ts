import { testJournal } from "@sanguine.build/testing/journal";
import init from "sql.js";
import { beforeAll, expect, test } from "vite-plus/test";

import { stores } from "../src/room/sqlite.ts";

let sql: Awaited<ReturnType<typeof init>>;

beforeAll(async () => {
  sql = await init();
});

test.each(["before", "after"])(
  "a lost COMMIT answer %s storage is unknown and retry stores once",
  async (when) => {
    const db = new sql.Database();

    try {
      const { journal } = stores(db);
      const claim = await journal.claim("canvas", "here", "one");

      if (claim.tag !== "claimed") {
        throw new Error("Missing claim");
      }

      const batch = {
        canvas: "canvas",
        history: claim.history,
        fence: claim.fence,
        log: "",
        expectedHead: 0,
        batchId: crypto.randomUUID(),
        entries: [Uint8Array.of(7)],
      };

      const run = db.run.bind(db);
      db.run = (statement, values) => {
        if (statement !== "COMMIT") {
          return run(statement, values);
        }

        if (when === "after") {
          run(statement, values);
        }

        throw new Error("Lost the commit answer");
      };

      expect(await journal.commit(batch)).toEqual({ tag: "unknown" });
      db.run = run;
      expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 1 });
      expect(await journal.read(batch, 0)).toEqual({
        tag: "entries",
        head: 1,
        entries: [{ position: 1, entry: Uint8Array.of(7) }],
      });
    } finally {
      db.close();
    }
  },
);

testJournal({
  newStore: async () => {
    const db = new sql.Database();
    const { journal, clients } = stores(db);

    return {
      db,
      open: async () => journal,
      clients: async () => clients,
      close: async () => {
        db.close();
      },
    };
  },
  damage: ({ db }) => ({
    loses: async ({ canvas, log }, position) => {
      db.run("DELETE FROM entry WHERE canvas = ? AND log = ? AND position = ?", [
        canvas,
        log,
        position,
      ]);
    },
    gets: async ({ canvas, log }, position, entry) => {
      db.run("INSERT INTO entry (canvas, log, position, entry) VALUES (?, ?, ?, ?)", [
        canvas,
        log,
        position,
        entry,
      ]);
    },
  }),
  time:
    ({ db }) =>
    async (canvas, ms) => {
      db.run("UPDATE canvas SET extended = extended - ? WHERE id = ?", [ms, canvas]);
    },
  restore:
    ({ db }) =>
    async (canvas, history, backTo) => {
      db.run(
        `UPDATE canvas SET history = ?, extended = NULL, for_stop = 0,
      earlier = json_insert(earlier, '$[#]', json_object('history', history, 'backTo', ?))
      WHERE id = ?`,
        [history, backTo, canvas],
      );
    },
});
