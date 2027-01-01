import { array, object, parse, picklist, string } from "valibot";

import type { ObjectState } from "./platform.ts";

const KeptMark = object({
  ...{ id: string(), ink: string(), writer: string() },
  state: picklist(["hiding", "hidden", "showing", "shown"]),
});

/**
 * A mark that the owner has hidden, with its ink, because the drawing gives it to nobody any more.
 * `hiding` and `showing`: the drawing has not done all of it yet, and trying again goes on with it.
 * `shown`: everybody sees it again. It stays here without its ink, because the drawing names the owner as
 * its writer now.
 */
export type HiddenMark = ReturnType<ReturnType<typeof openMarks>["all"]>[number];

export function openMarks({ sql, sync }: Pick<ObjectState["storage"], "sql" | "sync">) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hidden_mark (
    id TEXT PRIMARY KEY, ink TEXT NOT NULL, writer TEXT NOT NULL, state TEXT NOT NULL
  ) STRICT`);

  const all = () =>
    parse(array(KeptMark), [
      ...sql.exec("SELECT id, ink, writer, state FROM hidden_mark ORDER BY rowid"),
    ]);

  return {
    all,
    hide: async (mark: { readonly id: string; readonly ink: string; readonly writer: string }) => {
      sql.exec(
        `INSERT INTO hidden_mark (id, ink, writer, state) VALUES (?, ?, ?, 'hiding')
         ON CONFLICT (id) DO UPDATE SET ink = excluded.ink, state = 'hiding'`,
        ...[mark.id, mark.ink, mark.writer],
      );
      await sync();
    },
    turn: async (id: string, state: "hidden" | "showing"): Promise<void> => {
      sql.exec("UPDATE hidden_mark SET state = ? WHERE id = ?", state, id);
      await sync();
    },
    shown: async (id: string): Promise<void> => {
      sql.exec("UPDATE hidden_mark SET state = 'shown', ink = '' WHERE id = ?", id);
      await sync();
    },
  };
}
