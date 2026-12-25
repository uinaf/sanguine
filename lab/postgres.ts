import { openPostgresClients, openPostgresJournal } from "@sanguine.build/journal/postgres";
import pg from "pg";

import { poolTimes } from "./budget.ts";
import type { Storage } from "./storage.ts";

/** The journal and the client ids of the lab, in a Postgres that already runs. */
export async function openPostgresStorage(
  connectionString: string,
  newId: () => string,
  report: (problem: Error) => void,
): Promise<Storage> {
  const pool = new pg.Pool({ connectionString, ...poolTimes });
  const journal = await openPostgresJournal(pool, newId, report);

  return {
    journal,
    clients: openPostgresClients(pool),
    close: () => {
      pool.end().catch(report);
    },
  };
}
