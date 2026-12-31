import { globSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

import { type App, startApp } from "@sanguine.build/testing";
import pg from "pg";
import { array, instance, object, parse } from "valibot";
import { onTestFinished } from "vite-plus/test";

import { type Cluster, startCluster } from "../../../packages/journal/test/cluster.ts";
import { tools } from "../../../tools/toolchain.ts";
import type { Log } from "./log.ts";
import { startWorker } from "./worker.ts";

/** The same demo, written with one of the two SDKs. */
export type Sdk = {
  readonly folder: string;
  /** The file with the canvas that the page must load. */
  readonly plan: string;
  /**
   * The same canvas and agent for the test alone. It has a page only when its agent has to stand still:
   * a kill can leave the cache of Vite half written.
   */
  readonly bare: string;
  /** The same two for Cloudflare. */
  readonly worker: string;
  readonly bareWorker: string;
  /** What the agent prints when its run was undone under its hands. */
  readonly cutOff: string;
};

const promise: Sdk = {
  ...{ folder: ".", plan: "/plan.ts", bare: "promise-server.ts" },
  ...{ worker: "../cloudflare.ts", bareWorker: "promise-worker.ts" },
  cutOff: "Planner could not go on: Error: the agent was stopped",
};

const effect: Sdk = {
  ...{ folder: "effect", plan: "/effect/plan.ts", bare: "effect-server.ts" },
  ...{ worker: "../effect/cloudflare.ts", bareWorker: "effect-worker.ts" },
  cutOff: "Planner was interrupted",
};

/** The demo in a process of its own. */
export type Running = AsyncDisposable &
  Pick<App, "url" | "folder" | "output" | "startAgent" | "kill" | "start">;

/** What starts the demo with one kind of storage, and what a test does there without the server. */
export type Place = {
  /**
   * The demo as its users start it. With `standsAfter`, it is the one for the test alone: its agent does
   * so many edits and then stands still.
   */
  readonly open: (sdk: Sdk, standsAfter?: number) => Promise<Running>;
  /** The database is a program of its own, so a commit can land after the server is dead. */
  readonly canLandLate: boolean;
  readonly readLog: (folder: string) => Promise<Log>;
  /** The insert of this entry, and of those up to `last`, takes long, inside its transaction. */
  readonly slowDown: (folder: string, position: number, last?: number) => Promise<void>;
  readonly speedUp: (folder: string) => Promise<void>;
  /** The server at this address is inside that insert. */
  readonly isInside: (url: string) => Promise<boolean>;
  /** Ends that insert from the side of the database, so nothing of its commit is stored. */
  readonly rollBack: () => Promise<void>;
  /** Waits until the database has done everything that a dead server sent. */
  readonly settle: () => Promise<void>;
  /** The last use. Many stories share one cluster. */
  readonly remove: () => Promise<void>;
};

const deadlineMs = 10_000;

async function waitForLastWrites(
  ask: (text: string) => Promise<{ readonly rowCount: number | null }>,
): Promise<void> {
  const deadline = performance.now() + deadlineMs;

  for (;;) {
    const { rowCount } = await ask(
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

const onNode =
  (program: string, settings: Readonly<Record<string, string>> = {}): Place["open"] =>
  ({ folder, bare }, standsAfter) =>
    standsAfter === undefined
      ? startApp(new URL(`../${folder}/${program}`, import.meta.url), { env: settings })
      : startApp(new URL(bare, import.meta.url), {
          env: { ...settings, STANDS_AFTER: String(standsAfter) },
        });

const Rows = array(object({ entry: instance(Uint8Array) }));

function change(file: string, text: string): void {
  using database = new DatabaseSync(file);

  database.exec(text);
}

const inFile = (open: Place["open"], fileIn: (folder: string) => string): Place => ({
  ...{ open, canLandLate: false },
  readLog: async (folder) => {
    using database = new DatabaseSync(fileIn(folder), { readOnly: true });
    const rows = database.prepare("SELECT entry FROM entry ORDER BY position").all();

    return parse(Rows, rows).map(({ entry }) => entry);
  },
  slowDown: async (folder, position, last = position) => {
    change(
      fileIn(folder),
      `CREATE TRIGGER slow AFTER INSERT ON entry WHEN NEW.position BETWEEN ${position} AND ${last} BEGIN
        SELECT count(*) FROM (
          WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000000000)
          SELECT i FROM n
        );
      END`,
    );
  },
  speedUp: async (folder) => {
    change(fileIn(folder), "DROP TRIGGER slow");
  },
  isInside: (url) =>
    fetch(`${url}/sanguine/agents`, { signal: AbortSignal.timeout(1000) }).then(
      () => false,
      (error: unknown) => Error.isError(error) && error.name === "TimeoutError",
    ),
  rollBack: async () => {},
  settle: async () => {},
  remove: async () => {},
});

const sqliteFile = (folder: string) => join(folder, ".sanguine/canvas.db");

const onSqlite = async (): Promise<Place> => inFile(onNode("server.ts"), sqliteFile);

export const failingPlanners = [promise, effect].map((sdk) => ({
  name: sdk.folder === "." ? "Promise" : "Effect",
  sdk,
  openPlace: async () => inFile(onNode("server.ts", { FAIL_INSTEAD_OF_WAITING: "1" }), sqliteFile),
}));

function fileOfObject(folder: string): string {
  const files = globSync("disk/canvas/*.sqlite", { cwd: folder }).filter(
    (file) => !file.endsWith("metadata.sqlite"),
  );

  const [file] = files;

  if (file === undefined || files.length > 1) {
    throw new Error(`there should be one object, not ${files.length}`);
  }

  return join(folder, file);
}

const onCloudflare = async (): Promise<Place> => inFile(startWorker, fileOfObject);

async function onCluster(cluster: Cluster): Promise<Place> {
  const name = await cluster.newDatabase();
  const { host, user, database } = cluster.at(name);

  async function ask(text: string) {
    const client = new pg.Client({ host, user, database });

    await client.connect();

    try {
      return await client.query(text);
    } finally {
      await client.end();
    }
  }

  return {
    canLandLate: true,
    open: onNode("postgres.ts", {
      DATABASE_URL: `postgres://${user}@/${database}?host=${encodeURIComponent(host)}`,
    }),
    readLog: async () => {
      const { rows } = await ask("SELECT entry FROM sanguine.entry ORDER BY position");

      return parse(Rows, rows).map(({ entry }) => entry);
    },
    slowDown: async (_, position, last = position) => {
      await ask(`
        CREATE FUNCTION wait_long() RETURNS trigger LANGUAGE plpgsql AS
          $$ BEGIN PERFORM pg_sleep(1.5); RETURN NEW; END $$;
        CREATE TRIGGER slow AFTER INSERT ON sanguine.entry FOR EACH ROW
          WHEN (NEW.position BETWEEN ${position} AND ${last}) EXECUTE FUNCTION wait_long()`);
    },
    speedUp: async () => {
      await ask("DROP FUNCTION wait_long() CASCADE");
    },
    isInside: async () => {
      const { rowCount } = await ask(
        "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'",
      );

      return rowCount === 1;
    },
    settle: () => waitForLastWrites(ask),
    remove: () => cluster.drop(name).then(() => {}),
    rollBack: async () => {
      await ask(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'PgSleep'",
      );
    },
  };
}

async function onPostgres(shared?: Cluster): Promise<Place> {
  if (shared !== undefined) {
    return onCluster(shared);
  }

  const cluster = await startCluster(tools.postgres);

  onTestFinished(() => cluster.stop());

  return onCluster(cluster);
}

export type Way = {
  readonly name: string;
  readonly sdk: Sdk;
  /** A new database, on this cluster or on one that lives as long as the test. */
  readonly openPlace: (cluster?: Cluster) => Promise<Place>;
};

export const promiseOnSqlite: Way = {
  name: "Promise on SQLite",
  sdk: promise,
  openPlace: onSqlite,
};

export const ways: ReadonlyArray<Way> = [
  promiseOnSqlite,
  { name: "Promise on Postgres", sdk: promise, openPlace: onPostgres },
  { name: "Promise on Cloudflare", sdk: promise, openPlace: onCloudflare },
  { name: "Effect on SQLite", sdk: effect, openPlace: onSqlite },
  { name: "Effect on Postgres", sdk: effect, openPlace: onPostgres },
  { name: "Effect on Cloudflare", sdk: effect, openPlace: onCloudflare },
];
