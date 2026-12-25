import type { Cluster } from "../../../packages/journal/test/cluster.ts";
import type { Setup } from "./crash.ts";
import { onCluster, onSqlite } from "./places.ts";

export const names = [
  "Promise on SQLite",
  "Promise on Postgres",
  "Effect on SQLite",
  "Effect on Postgres",
] as const;

export type Name = (typeof names)[number];

/** Each story gets a new database. */
export const setUp = async (name: Name, cluster: Cluster): Promise<Setup> =>
  ({
    "Promise on SQLite": async () => ({ place: await onSqlite(), program: "promise-server.ts" }),
    "Promise on Postgres": async () => ({
      ...{ place: await onCluster(cluster), program: "promise-server.ts" },
    }),
    "Effect on SQLite": async () => ({ place: await onSqlite(), program: "effect-server.ts" }),
    "Effect on Postgres": async () => ({
      ...{ place: await onCluster(cluster), program: "effect-server.ts" },
    }),
  })[name]();
