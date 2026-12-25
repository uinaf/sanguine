import pg from "pg";
import { array, instance, object, parse } from "valibot";

import { startCluster } from "../../packages/journal/test/cluster.ts";
import { tools } from "../../tools/toolchain.ts";
import { poolTimes } from "../budget.ts";
import { later } from "./lab.ts";

const Rows = array(object({ entry: instance(Uint8Array) }));

type Database = { url: string; entriesOf: (canvas: string) => Promise<Array<Uint8Array>> };

/** An empty database in a Postgres server of its own, and a way to read it without the lab. */
export async function newDatabase(): Promise<Database> {
  const cluster = await startCluster(tools.postgres);

  later(() => cluster.stop());

  const { host, user, database } = cluster.at(await cluster.newDatabase());
  const pool = new pg.Pool({ host, user, database, ...poolTimes });

  later(() => pool.end());

  return {
    url: `postgres://${user}@/${database}?host=${encodeURIComponent(host)}`,
    entriesOf: async (canvas) => {
      const { rows } = await pool.query(
        "SELECT entry FROM sanguine.entry WHERE canvas = $1 ORDER BY position",
        [canvas],
      );

      return parse(Rows, rows).map(({ entry }) => entry);
    },
  };
}
