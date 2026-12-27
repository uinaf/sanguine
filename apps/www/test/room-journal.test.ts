import { testJournal } from "@sanguine.build/testing/journal";
import init from "sql.js";
import { beforeAll } from "vite-plus/test";

import { stores } from "../src/room/sqlite.ts";

let sql: Awaited<ReturnType<typeof init>>;

beforeAll(async () => {
  sql = await init();
});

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
