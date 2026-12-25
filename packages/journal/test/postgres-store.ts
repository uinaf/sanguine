import type { ChildProcess } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

import pg from "pg";
import { array, number, object, parse } from "valibot";
import { expect } from "vite-plus/test";

import { openPostgresClients, openPostgresJournal } from "../src/postgres.ts";
import { patience, poolTimes } from "./budget.ts";
import type { Cluster } from "./cluster.ts";
import { startProcess } from "./second-process.ts";
import type { SnapshotAdapter, SnapshotJournal } from "./snapshot-suite.ts";
import type { Answer } from "../src/journal.ts";
import type { Step } from "../../testing/src/steps.ts";
import type { Adapter, Store, Writer } from "../../testing/src/suite.ts";

const gate = 36;
const writerName = "the second process";

export type PostgresStore = Omit<Store, "open"> & {
  open: (canvas: string) => Promise<SnapshotJournal>;
  cluster: Cluster;
  database: string;
  pool: pg.Pool;
  children: Set<ChildProcess>;
};

/** For a server without copies, which has nothing to report. */
export function fail(problem: Error): never {
  throw problem;
}

const Pids = array(object({ pid: number() }));

/** The process in the server that works for a client with this name, and what it waits for. */
export async function pidOf(client: pg.Client, name: string, isHeld: boolean): Promise<number> {
  for (let left = patience.lockMs; left > 0; left -= patience.betweenMs) {
    const { rows } = await client.query(
      `SELECT pid FROM pg_stat_activity WHERE application_name = $1 AND ($2 = false OR wait_event_type = 'Lock')`,
      [name, isHeld],
    );

    const [found] = parse(Pids, rows);

    if (found !== undefined) {
      return found.pid;
    }

    await sleep(patience.betweenMs);
  }

  throw new Error(`nobody in the server ${isHeld ? "waits" : "works"} for "${name}"`);
}

/** Stops each commit of this database at a step, until this client ends. */
export async function holdAt(
  client: pg.Client,
  step: Exclude<Step, "after the commit">,
): Promise<void> {
  if (step === "before the lock") {
    await client.query("BEGIN; SELECT FROM sanguine.canvas FOR UPDATE");

    return;
  }

  await client.query(`
    SELECT pg_advisory_lock(${gate});
    CREATE FUNCTION wait_here() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      PERFORM pg_advisory_xact_lock(${gate});
      RETURN NULL;
    END $$;
    CREATE TRIGGER wait_here ${
      step === "with the lock"
        ? "BEFORE INSERT ON sanguine.entry"
        : "AFTER INSERT OR UPDATE ON sanguine.log"
    } FOR EACH STATEMENT EXECUTE FUNCTION wait_here();
  `);
}

async function startWriter(store: PostgresStore): Promise<Writer> {
  const { cluster, database, children } = store;
  const place = JSON.stringify({ ...cluster.at(database), application_name: writerName });
  const { claims, commits } = await startProcess("postgres-writer.ts", [place], children);

  return {
    ...{ claims, commits },
    dies: async (batch, step) => {
      const client = new pg.Client(cluster.at(database));

      client.on("error", () => {});
      await client.connect();

      const isStored = step === "after the commit";

      if (!isStored) {
        await holdAt(client, step);
      }

      const answers = commits([batch]);

      if (isStored) {
        await answers;
      }

      const pid = await pidOf(client, writerName, !isStored);

      const isCut = new Promise<void>((resolve) => {
        client.once("end", resolve);
      });

      process.kill(pid, "SIGKILL");
      await isCut;

      const [answer] = await answers;

      await cluster.isBack();

      expect(answer?.tag, `the answer, when the server was killed ${step}`).toBe(
        isStored ? "stored" : "unknown",
      );
    },
  };
}

/** Asks something that waits for a standby, and cancels this wait, as an operator could. */
export async function unconfirmed<Said>(
  client: pg.Client,
  waiting: string,
  ask: () => Promise<Said>,
): Promise<Said | string> {
  let isAnswered = false;
  let hasWaited = false;

  const answer = ask()
    .catch(() => (hasWaited ? "no answer" : "an error at once"))
    .finally(() => {
      isAnswered = true;
    });

  const waits = "FROM pg_stat_activity WHERE application_name = $1 AND wait_event = 'SyncRep'";

  await expect
    .poll(async () => {
      const { rowCount } = await client.query(`SELECT ${waits}`, [waiting]);

      hasWaited ||= rowCount === 1;

      return isAnswered || hasWaited;
    })
    .toBe(true);
  await client.query(`SELECT pg_cancel_backend(pid) ${waits}`, [waiting]);

  return answer;
}

/** One database for all canvases of a store. */
export const postgresIn = (
  cluster: () => Cluster,
): Adapter<PostgresStore> & SnapshotAdapter<PostgresStore> => ({
  newStore: async () => {
    const database = await cluster().newDatabase();
    const pool = new pg.Pool({ ...cluster().at(database), ...poolTimes });
    const children = new Set<ChildProcess>();
    const journal = await openPostgresJournal(pool, () => "history", fail);

    return {
      ...{ cluster: cluster(), database, pool, children },
      open: async () => journal,
      clients: async () => openPostgresClients(pool),
      close: async () => {
        for (const child of children) {
          child.kill("SIGKILL");
        }

        await pool.end();
        await cluster().drop(database);
      },
    };
  },
  secondProcess: startWriter,
  damage: ({ pool }) => ({
    loses: async ({ canvas, log }, position) => {
      await pool.query(
        "DELETE FROM sanguine.entry WHERE canvas = $1 AND log = $2 AND position = $3",
        [canvas, log, position],
      );
    },
    gets: async ({ canvas, log }, position, entry) => {
      await pool.query(
        "INSERT INTO sanguine.entry (canvas, log, position, entry) VALUES ($1, $2, $3, $4)",
        [canvas, log, position, entry],
      );
    },
    losesPart: async (...part) => {
      await pool.query(
        "DELETE FROM sanguine.snapshot_part WHERE canvas = $1 AND name = $2 AND number = $3",
        part,
      );
    },
    changesPart: async (canvas, name, at, bytes) => {
      await pool.query(
        "UPDATE sanguine.snapshot_part SET bytes = $4 WHERE canvas = $1 AND name = $2 AND number = $3",
        [canvas, name, at, bytes],
      );
    },
    copiesPart: async (canvas, { from, to }) => {
      await pool.query(
        `UPDATE sanguine.snapshot_part p SET bytes = o.bytes, digest = o.digest
        FROM sanguine.snapshot_part o
        WHERE o.canvas = $1 AND o.name = $2 AND o.number = $3
          AND p.canvas = $1 AND p.name = $4 AND p.number = $5`,
        [canvas, ...from, ...to],
      );
    },
  }),
  time:
    ({ pool }) =>
    async (canvas, ms) => {
      await pool.query(
        "UPDATE sanguine.canvas SET extended = extended - $2 * interval '1 ms' WHERE id = $1",
        [canvas, ms],
      );
    },
  restore:
    ({ pool }) =>
    async (canvas, history, backTo) => {
      await pool.query(
        `UPDATE sanguine.canvas
        SET history = $2, extended = NULL, for_stop = false, earlier = earlier || history, back_to = back_to || $3::bigint
        WHERE id = $1`,
        [canvas, history, backTo],
      );
    },
});
