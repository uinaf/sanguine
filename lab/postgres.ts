import { openPostgresClients, openPostgresJournal } from "@sanguine.build/journal/postgres";
import type { Pool } from "pg";

import type { Storage } from "./storage.ts";

/** The journal and the client ids of the lab, in a Postgres that already runs. */
export async function openPostgresStorage(
  pool: Pool,
  newId: () => string,
  report: (problem: Error) => void,
): Promise<Storage> {
  return {
    journal: await openPostgresJournal(pool, newId, report),
    clients: openPostgresClients(pool),
    close: () => {
      pool.end().catch(report);
    },
  };
}
