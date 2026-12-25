import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

import pg from "pg";
import { array, instance, object, parse } from "valibot";
import { onTestFinished } from "vite-plus/test";

import { startCluster } from "../../../packages/journal/test/cluster.ts";
import { tools } from "../../../tools/toolchain.ts";
import type { Log } from "./log.ts";

/** The same demo, written with one of the two SDKs. */
export type Sdk = {
  readonly folder: string;
  /** What the agent prints when its run was undone under its hands. */
  readonly cutOff: string;
};

const promise: Sdk = {
  folder: ".",
  cutOff: "Planner could not go on: Error: the agent was stopped",
};

const effect: Sdk = { folder: "effect", cutOff: "Planner was interrupted" };

/**
 * What starts the demo with one kind of storage, and how to read its log without the server. The folder
 * is the one in which the server runs.
 */
export type Place = {
  readonly program: string;
  readonly settings: Readonly<Record<string, string>>;
  readonly readLog: (folder: string) => Promise<Log>;
};

const deadlineMs = 10_000;

async function waitForLastWrites(client: pg.Client): Promise<void> {
  const deadline = performance.now() + deadlineMs;

  for (;;) {
    const { rowCount } = await client.query(
      "SELECT FROM pg_stat_activity WHERE datname = current_database() AND backend_type = 'client backend' AND pid <> pg_backend_pid()",
    );

    if (rowCount === 0) {
      return;
    }

    if (performance.now() > deadline) {
      throw new Error("Postgres still has sessions of the killed server.");
    }

    await sleep(10);
  }
}

const Rows = array(object({ entry: instance(Uint8Array) }));

const onSqlite = async (): Promise<Place> => ({
  ...{ program: "server.ts", settings: {} },
  readLog: async (folder) => {
    const database = new DatabaseSync(join(folder, ".sanguine/canvas.db"), { readOnly: true });

    try {
      const rows = database.prepare("SELECT entry FROM entry ORDER BY position").all();

      return parse(Rows, rows).map(({ entry }) => entry);
    } finally {
      database.close();
    }
  },
});

async function onPostgres(): Promise<Place> {
  const cluster = await startCluster(tools.postgres);

  onTestFinished(() => cluster.stop());

  const { host, user, database } = cluster.at(await cluster.newDatabase());

  return {
    program: "postgres.ts",
    settings: {
      DATABASE_URL: `postgres://${user}@/${database}?host=${encodeURIComponent(host)}`,
    },
    readLog: async () => {
      const client = new pg.Client({ host, user, database });

      await client.connect();

      try {
        await waitForLastWrites(client);

        const { rows } = await client.query("SELECT entry FROM sanguine.entry ORDER BY position");

        return parse(Rows, rows).map(({ entry }) => entry);
      } finally {
        await client.end();
      }
    },
  };
}

export type Way = {
  readonly name: string;
  readonly sdk: Sdk;
  readonly openPlace: () => Promise<Place>;
};

export const ways: ReadonlyArray<Way> = [
  { name: "the Promise SDK on SQLite", sdk: promise, openPlace: onSqlite },
  { name: "the Promise SDK on Postgres", sdk: promise, openPlace: onPostgres },
  { name: "the Effect SDK on SQLite", sdk: effect, openPlace: onSqlite },
  { name: "the Effect SDK on Postgres", sdk: effect, openPlace: onPostgres },
];
