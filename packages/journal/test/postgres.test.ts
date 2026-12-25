import pg from "pg";
import { object, parse, string } from "valibot";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import { tools } from "../../../tools/toolchain.ts";
import { openPostgresJournal } from "../src/postgres.ts";
import { type Cluster, startCluster } from "./cluster.ts";
import { fail, holdAt, pidOf, postgresIn } from "./postgres-store.ts";
import { bytes, claimed, testJournal, whatItReads } from "./suite.ts";

let cluster: Cluster;

beforeAll(async () => {
  cluster = await startCluster(tools.postgres);
});

afterAll(() => cluster.stop());

const adapter = postgresIn(() => cluster);

testJournal(adapter);

async function opened() {
  const store = await adapter.newStore();
  const client = new pg.Client(cluster.at(store.database));

  client.on("error", () => {});
  await client.connect();
  onTestFinished(async () => {
    await client.end();
    await store.close();
  });

  return { ...(await claimed(await store.open("canvas"))), store, client };
}

async function waitForCopies(client: pg.Client, watched: pg.Pool, names: string): Promise<void> {
  await client.query(`ALTER SYSTEM SET synchronous_standby_names = '${names}'`);
  await client.query("SELECT pg_reload_conf()");
  await expect
    .poll(async () => {
      const { rowCount } = await watched.query(
        "SELECT FROM pg_settings WHERE name = 'synchronous_standby_names' AND setting = $1",
        [names],
      );

      return rowCount;
    })
    .toBe(1);
}

const openedWith = async (setting: string): Promise<string> => {
  const { store, client } = await opened();

  await client.query(`ALTER DATABASE ${store.database} SET ${setting}`);

  const pool = new pg.Pool(cluster.at(store.database));

  onTestFinished(() => pool.end());

  return openPostgresJournal(pool, () => "history", fail).then(
    () => "opened",
    (error: unknown) => parse(object({ message: string() }), error).message,
  );
};

test("a database that may lose a confirmed batch, or reads old rows, is refused", async () => {
  expect(await openedWith("synchronous_commit = off")).toBe(
    "Postgres may confirm a save before the disk has it, because synchronous_commit is off. Turn it on",
  );
  expect(await openedWith("default_transaction_isolation = 'repeatable read'")).toBe(
    "the journal needs the isolation level read committed, and it is repeatable read",
  );
  expect(await openedWith("synchronous_commit = remote_apply")).toBe("opened");
});

async function follow(client: pg.Client): Promise<void> {
  const copy = new pg.Client({ ...cluster.at("postgres"), ...{ replication: "true" } });

  const following = async () =>
    (await client.query("SELECT FROM pg_stat_replication WHERE state IN ('catchup', 'streaming')"))
      .rowCount;

  copy.on("error", () => {});
  await copy.connect();

  const { rows } = await copy.query("IDENTIFY_SYSTEM");
  const { xlogpos } = parse(object({ xlogpos: string() }), rows[0]);

  onTestFinished(async () => {
    copy.end().catch(() => {});
    await expect.poll(following).toBe(0);
  });
  copy.query(`START_REPLICATION PHYSICAL ${xlogpos}`).catch(() => {});
  await expect.poll(following).toBe(1);
}

test("a journal says once when the settings alone do not stop an old primary", async () => {
  const { store, client } = await opened();

  const saidWith = async (names: string, confirms = "on"): Promise<string> => {
    const said: Array<string> = [];

    await client.query(`ALTER DATABASE ${store.database} SET synchronous_commit = ${confirms}`);

    const pool = new pg.Pool({ ...cluster.at(store.database), application_name: "opens" });

    onTestFinished(() => pool.end());
    await waitForCopies(client, pool, names);

    let isOpen = false;

    const opening = openPostgresJournal(
      pool,
      () => "history",
      ({ message }) => said.push(message),
    ).finally(() => {
      isOpen = true;
    });

    try {
      await expect
        .poll(async () => {
          const { rowCount } = await client.query(
            "SELECT FROM pg_stat_activity WHERE application_name = 'opens' AND wait_event = 'SyncRep'",
          );

          return isOpen || rowCount === 1;
        })
        .toBe(true);
    } finally {
      await waitForCopies(client, pool, "");
    }

    const journal = await opening;

    await journal.claim("canvas");
    await journal.claim("canvas");

    return said
      .map((message) => message.replace(/^.*take its place: (\d+).* a save: (\d+) .*$/, "$2 of $1"))
      .join(", ");
  };

  expect(await saidWith(""), "no copy").toBe("");
  expect(await saidWith("a"), "the only copy").toBe("");
  expect(await saidWith("ANY 2 (a, b)"), "both").toBe("");
  expect(await saidWith("ANY 1 (a, b)"), "one of two").toBe("1 of 2");
  expect(await saidWith("a, b"), "the first of two").toBe("1 of 2");
  expect(await saidWith("a", "local"), "nobody waits").toBe("0 of 1");
  await follow(client);
  expect(await saidWith(""), "a copy that need not confirm").toBe("0 of 1");
});

test("a claim that waits for a batch names the head after it", async () => {
  const { store, journal, batch, client } = await opened();
  const other = new pg.Pool({ ...cluster.at(store.database), application_name: "the next owner" });
  const next = await openPostgresJournal(other, () => "history", fail);

  onTestFinished(() => other.end());
  await holdAt(client, "after the entries");

  const answer = journal.commit(batch);
  const watcher = new pg.Client(cluster.at(store.database));

  await watcher.connect();
  onTestFinished(() => watcher.end());
  await expect
    .poll(async () => {
      const { rowCount } = await watcher.query(
        "SELECT FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
      );

      return rowCount;
    })
    .toBe(1);

  const claim = next.claim("canvas");

  await pidOf(watcher, "the next owner", true);
  await client.query("SELECT pg_advisory_unlock_all()");
  expect(await answer).toEqual({ tag: "stored", head: 2 });
  expect(await claim).toEqual({ history: "history", fence: batch.fence + 1, head: 2 });
});

for (const [end, call] of [
  ["cancels", "pg_cancel_backend"],
  ["ends", "pg_terminate_backend"],
] as const) {
  test(`somebody ${end} the wait for a copy of the database: the answer is unknown`, async () => {
    const { store, client } = await opened();

    const pool = new pg.Pool({ ...cluster.at(store.database), application_name: "waits", max: 1 });
    const journal = await openPostgresJournal(pool, () => "history", fail);
    const { batch } = await claimed(journal);

    onTestFinished(() => pool.end());
    await waitForCopies(client, pool, "nobody");

    try {
      const answer = journal.commit(batch);

      await expect
        .poll(async () => {
          const { rowCount } = await client.query(
            `SELECT ${call}(pid) FROM pg_stat_activity WHERE application_name = 'waits' AND wait_event = 'SyncRep'`,
          );

          return rowCount;
        })
        .toBe(1);
      expect(await answer).toEqual({ tag: "unknown" });
    } finally {
      await waitForCopies(client, pool, "");
    }

    expect(await journal.commit(batch), "the same batch again").toEqual({ tag: "stored", head: 2 });
    expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2");
  });
}

test("a claim holds only after the copies of the database confirmed it", async () => {
  const { store, client } = await opened();
  const pool = new pg.Pool({ ...cluster.at(store.database), application_name: "renews", max: 1 });
  const { journal, batch } = await claimed(await openPostgresJournal(pool, () => "history", fail));

  onTestFinished(() => pool.end());
  await waitForCopies(client, pool, "nobody");

  try {
    let said: string | undefined;

    const answer = journal
      .renew(batch)
      .catch(() => "no answer")
      .then((word) => (said = word));

    await expect
      .poll(async () => {
        const { rowCount } = await client.query(
          "SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE application_name = 'renews' AND wait_event = 'SyncRep'",
        );

        return said !== undefined || rowCount === 1;
      })
      .toBe(true);
    expect(await answer).toBe("no answer");
  } finally {
    await waitForCopies(client, pool, "");
  }

  expect(await journal.renew(batch), "when nobody has to confirm").toBe("held");
});

test("a connection that the server ends during a commit leaves the answer unknown", async () => {
  const { store, client } = await opened();
  const pool = new pg.Pool({ ...cluster.at(store.database), application_name: "is ended" });
  const { journal, batch } = await claimed(await openPostgresJournal(pool, () => "history", fail));

  onTestFinished(() => pool.end());
  await holdAt(client, "with the lock");

  const answer = journal.commit(batch);
  const watcher = new pg.Client(cluster.at(store.database));

  await watcher.connect();
  onTestFinished(() => watcher.end());
  await watcher.query("SELECT pg_terminate_backend($1)", [await pidOf(watcher, "is ended", true)]);
  expect(await answer).toEqual({ tag: "unknown" });
  await client.query("SELECT pg_advisory_unlock_all()");
  expect(await journal.commit(batch), "the same batch again").toEqual({ tag: "stored", head: 2 });
});

test("a server that is not there makes a commit fail, and it can be sent again", async () => {
  const { store, journal, batch } = await opened();
  const outside = new pg.Client(cluster.at("postgres"));

  await outside.connect();
  onTestFinished(() => outside.end());
  await outside.query(`ALTER DATABASE ${store.database} ALLOW_CONNECTIONS false`);
  await outside.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1", [
    store.database,
  ]);
  await expect.poll(() => store.pool.totalCount).toBe(0);
  expect(await journal.commit(batch)).toEqual({ tag: "failed", reason: "unavailable" });
  expect(await journal.renew(batch).catch(() => "no answer")).toBe("no answer");
  await outside.query(`ALTER DATABASE ${store.database} ALLOW_CONNECTIONS true`);
  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
});

test("a commit that the database takes back at its end is a failure, and can be sent again", async () => {
  const { journal, batch, client } = await opened();

  await client.query(`
    CREATE TABLE late (canvas text REFERENCES sanguine.canvas DEFERRABLE INITIALLY DEFERRED);
    CREATE FUNCTION late() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN INSERT INTO late VALUES ('nobody'); RETURN NULL; END $$;
    CREATE TRIGGER late AFTER INSERT ON sanguine.entry EXECUTE FUNCTION late();
  `);
  expect(await journal.commit({ ...batch, entries: [bytes(1), bytes(2)] })).toEqual({
    tag: "failed",
    reason: "unavailable",
  });
  expect(await whatItReads(journal, batch)).toBe("");
  await client.query("DROP TRIGGER late ON sanguine.entry");
  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
});
