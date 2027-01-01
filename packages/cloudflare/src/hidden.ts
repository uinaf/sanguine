import type { ObjectStorage } from "@sanguine.build/journal/object";
import { array, object, parse, string } from "valibot";

export type Hidden = {
  readonly ids: () => ReadonlySet<string>;
  /** Resolves when it is on the disk. The open room still has the ids of before. */
  readonly become: (ids: ReadonlyArray<string>) => Promise<void>;
};

const Rows = array(object({ id: string() }));

/** Which objects of the canvas go to nobody with their content. */
export function openHidden(storage: Pick<ObjectStorage, "sql" | "sync">): Hidden {
  const { sql } = storage;

  sql.exec("CREATE TABLE IF NOT EXISTS hidden_object (id TEXT PRIMARY KEY) STRICT, WITHOUT ROWID");

  return {
    ids: () =>
      new Set(parse(Rows, [...sql.exec("SELECT id FROM hidden_object")]).map(({ id }) => id)),
    become: async (ids) => {
      const list = JSON.stringify(ids);

      sql.exec("DELETE FROM hidden_object WHERE id NOT IN (SELECT value FROM json_each(?))", list);
      sql.exec("INSERT OR IGNORE INTO hidden_object SELECT value FROM json_each(?)", list);
      await storage.sync();
    },
  };
}
