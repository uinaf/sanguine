import { openClients, openJournal, type Database } from "@sanguine.build/journal/inside";
import type { Database as SQLite } from "sql.js";

export function stores(db: SQLite) {
  const inTransaction: Database["inTransaction"] = (work) => {
    db.run("BEGIN");

    try {
      const result = work();
      db.run("COMMIT");

      return result;
    } catch (error) {
      db.run("ROLLBACK");
      throw error;
    }
  };

  const file: Database = {
    exec: (sql) => {
      db.exec(sql);
    },
    prepare: (sql) => {
      function* rows(...values: Array<number | string | Uint8Array>) {
        const statement = db.prepare(sql, values);

        try {
          while (statement.step()) {
            yield statement.getAsObject();
          }
        } finally {
          statement.free();
        }
      }

      return {
        iterate: rows,
        get: (...values) => Array.from(rows(...values))[0],
        all: (...values) => Array.from(rows(...values)),
        run: (...values) => {
          db.run(sql, [...values]);

          return { changes: db.getRowsModified() };
        },
      };
    },
    inTransaction,
    inOneWrite: (work) => {
      let committing = false;

      try {
        return inTransaction(() => {
          const result = work();
          committing = true;

          return result;
        });
      } catch {
        return committing ? { tag: "unknown" } : { tag: "failed", reason: "unavailable" };
      }
    },
    inOneMoment: (work) => work(),
    hasSpaceFor: () => true,
  };

  return { journal: openJournal(file, () => crypto.randomUUID()), clients: openClients(file) };
}
