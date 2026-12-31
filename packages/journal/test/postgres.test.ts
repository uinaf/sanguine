import { fork } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import pg from "pg";
import { array, number, object, parse, string, tuple } from "valibot";
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from "vite-plus/test";

import "../../core/test/whole.ts";
import { tools } from "../../../tools/toolchain.ts";
import type { Answer, Batch, Journal } from "../src/journal.ts";
import { schema } from "../src/postgres-schema.ts";
import { lateWrites, patience as shipped } from "../src/budget.ts";
import { openPostgresJournal } from "../src/postgres.ts";
import { patience, poolTimes, soonMs } from "./budget.ts";
import { type Cluster, startCluster } from "./cluster.ts";
import { fail, holdAt, pidOf, postgresIn, unconfirmed } from "./postgres-store.ts";
import { type Reopened, undoNativeWork } from "./native-undo.ts";
import { testSnapshots } from "./snapshot-suite.ts";
import { startNetwork } from "./silent.ts";
import { digestOf } from "./digest.ts";
import { formatsInUse } from "./formats.ts";
import { undoTenThousand } from "./undo.ts";
import {
  bytes,
  claimed,
  isTaken,
  testJournal,
  testJournalPages,
  whatItReads,
  whatTheOwnerReads,
} from "../../testing/src/suite.ts";
import { steps } from "../../testing/src/steps.ts";
import { takes } from "../../testing/src/takes.ts";

let cluster: Cluster;

beforeAll(async () => {
  cluster = await startCluster(tools.postgres);
});

afterAll(() => cluster.stop());

const adapter = postgresIn(() => cluster);

testJournal(adapter);

testJournalPages(adapter);

testSnapshots(adapter);

test("a restore with a lower fence between pages names the new history", async () => {
  const { journal, batch, client } = await opened();
  const { fence } = await takes(journal, batch.canvas);
  const owner = { ...batch, fence };
  const entries = [new Uint8Array(1024 * 1024), bytes(2)];

  expect(await journal.commit({ ...owner, entries })).toEqual({ tag: "stored", head: 2 });
  const first = await journal.read(owner, 0);
  expect(first.tag === "entries" && first.entries.length).toBe(1);
  expect(fence).toBeGreaterThan(1);
  await client.query(
    "UPDATE sanguine.canvas SET history = 'restored', fence = 1, earlier = earlier || history, back_to = back_to || 2::bigint",
  );
  expect(await journal.read(owner, 1)).toEqual({
    tag: "restored",
    history: "restored",
    earlier: [batch.history],
  });
});

test("one entry undoes 10,000 creates on Postgres", async () => {
  await undoTenThousand(await opened());
});

async function reopenedDatabase(): Promise<Reopened> {
  const store = await adapter.newStore();

  onTestFinished(() => store.close());

  return {
    open: async () => {
      const pool = new pg.Pool({ ...cluster.at(store.database), ...poolTimes });

      return {
        journal: await openPostgresJournal(pool, () => "history", fail),
        close: () => pool.end(),
      };
    },
    dies: async (batch, step) => {
      const writer = await adapter.secondProcess?.(store);

      await (writer ?? expect.fail("Postgres has no second process")).dies(batch, step);
    },
  };
}

test.each(steps)("an undo of 16 native changes on Postgres survives a kill %s", async (step) => {
  await undoNativeWork(await reopenedDatabase(), { changes: 16, step });
});

test("one entry undoes 10,000 native changes on Postgres, also after a kill", async () => {
  await undoNativeWork(await reopenedDatabase(), { changes: 10_000, step: "after the entries" });
});

test("a full disk of Postgres is told apart, and the work is stored once there is space", async () => {
  const { journal, batch, client, store } = await opened();
  const snapshots = await store.open("canvas");
  const full = { tag: "failed", reason: "full" };

  await client.query(`
    CREATE FUNCTION full_disk() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'could not extend file' USING ERRCODE = 'disk_full'; END $$;
    CREATE TRIGGER full_disk BEFORE INSERT ON sanguine.entry
      FOR EACH STATEMENT EXECUTE FUNCTION full_disk();
    CREATE TRIGGER full_disk BEFORE INSERT OR UPDATE OR DELETE ON sanguine.snapshot
      FOR EACH STATEMENT EXECUTE FUNCTION full_disk();
  `);
  expect(await journal.commit(batch)).toEqual(full);
  await client.query("DROP TRIGGER full_disk ON sanguine.entry");
  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
  expect(await snapshots.beginSnapshot(batch, "a", 2)).toEqual(full);
  await client.query("DROP TRIGGER full_disk ON sanguine.snapshot");
  expect(await snapshots.beginSnapshot(batch, "a", 2)).toEqual({ tag: "done" });
});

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
  const writer = new pg.Client({ ...cluster.at("postgres"), application_name: "a first write" });
  let hasWaited = false;

  writer.on("notice", () => {
    hasWaited = true;
  });
  await writer.connect();

  const waits = async (): Promise<boolean> => {
    let isDone = false;

    hasWaited = false;

    const write = writer.query("SELECT pg_logical_emit_message(true, 'test', '')").finally(() => {
      isDone = true;
    });

    while (!isDone) {
      await client.query(
        "SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE application_name = 'a first write' AND wait_event = 'SyncRep'",
      );
    }

    await write;

    return hasWaited;
  };

  await client.query(`ALTER SYSTEM SET synchronous_standby_names = '${names}'`);
  await client.query("SELECT pg_reload_conf()");

  try {
    await expect
      .poll(async () => {
        const { rowCount } = await watched.query(
          "SELECT FROM pg_settings WHERE name = 'synchronous_standby_names' AND setting = $1",
          [names],
        );

        return rowCount === 1 && (await waits()) === (names !== "");
      })
      .toBe(true);
  } finally {
    await writer.end();
  }
}

const openedWith = async (setting: string): Promise<string> => {
  const { store, client } = await opened();

  await client.query(`ALTER DATABASE ${store.database} SET ${setting}`);

  const pool = new pg.Pool({ ...cluster.at(store.database), ...poolTimes });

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

const whyNot = async (answer: Promise<unknown>): Promise<string> =>
  answer.then(
    (said) => JSON.stringify(said),
    (error: unknown) => parse(object({ message: string() }), error).message,
  );

test("a database is checked again on each write, and a copy answers nothing", async () => {
  const other = await startCluster(tools.postgres);
  const client = new pg.Client(other.at("postgres"));

  client.on("error", () => {});
  onTestFinished(() => other.stop());
  await client.connect();

  const database = await other.newDatabase();
  const pool = new pg.Pool({ ...other.at(database), ...poolTimes });

  onTestFinished(() => pool.end());

  const { journal, batch } = await claimed(await openPostgresJournal(pool, () => "history", fail));

  await journal.commit(batch);

  const next = { ...batch, batchId: "the next", expectedHead: 2 };

  const writes = async () => [
    await whyNot(openPostgresJournal(pool, () => "history", fail)),
    await whyNot(journal.claim("canvas", "a", "1")),
    await whyNot(journal.renew(batch)),
    await whyNot(journal.commit(next)),
  ];

  const set = async (fsync: "on" | "off"): Promise<void> => {
    await client.query(`ALTER SYSTEM SET fsync = ${fsync}`);
    await client.query("SELECT pg_reload_conf()");
    await expect
      .poll(async () => {
        const { rows } = await pool.query<{ now: string }>(
          "SELECT current_setting('fsync') AS now",
        );

        return rows[0]?.now;
      })
      .toBe(fsync);
  };

  const mayBeLate = expect.stringContaining("because fsync is off");
  const failed = JSON.stringify({ tag: "failed", reason: "unavailable" });

  await set("off");
  expect(await writes(), "without fsync").toEqual([mayBeLate, mayBeLate, mayBeLate, failed]);
  await set("on");
  expect(await whatItReads(journal, batch), "nothing more was stored").toBe("1: 1; 2: 2");
  await other.becomeCopy();

  const isCopy = "this database is a copy, and the journal needs the primary";

  expect(await whyNot(journal.read(batch, 0))).toBe(isCopy);
  expect(await whyNot(journal.find(batch, []))).toBe(isCopy);
  expect(await writes(), "on a copy").toEqual([isCopy, isCopy, isCopy, failed]);
});

test("a read gives the entries in order, and a part ends at 1 MiB", async () => {
  const { store, journal, batch, client } = await opened();
  const small = Array.from({ length: 10 }, () => new Uint8Array(256 * 1024));

  await journal.commit({ ...batch, entries: [...small, new Uint8Array(1024 * 1024), bytes(12)] });

  const lengthAfter = async (after: number) => {
    const reading = await journal.read(batch, after);

    return reading.tag === "entries" ? [reading.head, reading.entries.length] : reading;
  };

  expect(await lengthAfter(0)).toEqual([12, 4]);
  expect(await lengthAfter(9), "a part with the largest").toEqual([12, 2]);
  expect(await lengthAfter(11), "the rest").toEqual([12, 1]);

  for (const way of ["indexscan", "bitmapscan"]) {
    await client.query(`ALTER DATABASE ${store.database} SET enable_${way} = off`);
  }

  const pool = new pg.Pool({ ...cluster.at(store.database), ...poolTimes });

  onTestFinished(() => pool.end());

  const { journal: scans, batch: own } = await claimed(
    await openPostgresJournal(pool, () => "history", fail),
    "another",
  );

  await scans.commit(own);
  await client.query(`
    WITH first AS (DELETE FROM sanguine.entry WHERE canvas = 'another' AND position = 1 RETURNING *)
    INSERT INTO sanguine.entry SELECT * FROM first
  `);
  expect(await whatItReads(scans, own), "when the first entry lies last").toBe("1: 1; 2: 2");
});

test("a connection that lost its network does not hold up the next question", async () => {
  const { store, client } = await opened();
  const network = await startNetwork(cluster.at(store.database).host);

  const pool = new pg.Pool({
    ...poolTimes,
    ...cluster.at(store.database),
    host: network.folder,
    max: 3,
  });

  onTestFinished(async () => {
    vi.useRealTimers();
    await network.stop();
    await pool.end();
  });

  const journal = await openPostgresJournal(pool, () => "history", fail);

  const batches = await Promise.all(
    ["one", "two"].map(async (canvas) => {
      const { history, fence, head } = await takes(journal, canvas);
      const place = { canvas, log: "", history, fence };

      return { ...place, expectedHead: head, batchId: "batch", entries: [bytes(1)] };
    }),
  );

  const said: Array<string> = [];

  network.goesSilent();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

  const saves = batches.map(async (batch) => {
    said.push((await journal.commit(batch)).tag);
  });

  await network.hasLost(2);
  network.isBack();

  const next = takes(journal, "three").then(({ head }) => `head ${head}`, String);

  vi.advanceTimersByTime(shipped.answerMs);
  vi.useRealTimers();
  await client.query("SELECT 1");
  expect(said.join(", ") || "no answer", "two saves into the silence").toBe("unknown, unknown");
  await Promise.all(saves);
  expect(await next, "a question that waited for a connection").toBe("head 0");
  expect(await Promise.all(batches.map((batch) => journal.commit(batch))), "again").toEqual([
    { tag: "stored", head: 1 },
    { tag: "stored", head: 1 },
  ]);
});

test("connections that never open give their places back, also in a pool without a limit", async () => {
  const { store } = await opened();
  const network = await startNetwork(cluster.at(store.database).host);

  const pool = new pg.Pool({
    ...{ ...cluster.at(store.database), host: network.folder, max: 3 },
    statement_timeout: poolTimes.statement_timeout,
  });

  onTestFinished(async () => {
    vi.useRealTimers();
    await network.stop();
    await pool.end();
  });

  const journal = await openPostgresJournal(pool, () => "history", fail);
  const { history, fence } = await takes(journal, "canvas");

  const heads = async (count: number): Promise<Array<string>> =>
    Promise.all(
      Array.from({ length: count }, () =>
        journal.read({ canvas: "canvas", log: "", history, fence }, 0).then(
          (reading) => reading.tag,
          () => "no answer",
        ),
      ),
    );

  network.goesSilent();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

  const lost = heads(3);

  await network.hasLost(3);
  vi.advanceTimersByTime(shipped.answerMs);
  vi.useRealTimers();
  network.isBack();
  expect(await Promise.race([lost, sleep(soonMs, "they still wait")])).toEqual([
    ...["no answer", "no answer", "no answer"],
  ]);
  expect(await heads(3)).toEqual(["entries", "entries", "entries"]);
});

test("a journal says once which time of a pool has no limit, and changes no number of the host", async () => {
  const { store } = await opened();

  const saidWith = async (times: Partial<typeof poolTimes>): Promise<string> => {
    const said: Array<string> = [];
    const pool = new pg.Pool({ ...cluster.at(store.database), ...times });

    onTestFinished(() => pool.end());

    const journal = await openPostgresJournal(
      pool,
      () => "history",
      ({ message }) => said.push(message),
    );

    await takes(journal, "canvas");

    const names = said.map((message) => message.replace(/^The pool has (?:a )?(\w+).*$/, "$1"));

    expect(pool.options.connectionTimeoutMillis).toBe(
      times.connectionTimeoutMillis ?? shipped.answerMs,
    );

    return names.join(", ") || "nothing";
  };

  const late = { ...poolTimes, statement_timeout: shipped.answerMs };

  expect(await saidWith(poolTimes), "both").toBe("nothing");
  expect(await saidWith({}), "none").toBe("statement_timeout");

  for (const none of [0, Number.NaN]) {
    expect(await saidWith({ ...poolTimes, connectionTimeoutMillis: none }), `${none}`).toBe(
      "connectionTimeoutMillis",
    );
  }

  expect(await saidWith(late), "later than the journal gives up").toBe("statement_timeout");
});

test("a pool with one connection is refused, because a save could hold it", async () => {
  const { store } = await opened();
  const pool = new pg.Pool({ ...cluster.at(store.database), ...poolTimes, max: 1 });

  onTestFinished(() => pool.end());
  expect(await whyNot(openPostgresJournal(pool, () => "history", fail))).toContain("Set it to 2");
});

test("many servers open a new database at once", async () => {
  const database = await cluster.newDatabase();

  const pools = Array.from(
    { length: 12 },
    () => new pg.Pool({ ...cluster.at(database), ...poolTimes }),
  );

  onTestFinished(async () => {
    await Promise.all(pools.map((pool) => pool.end()));
    await cluster.drop(database);
  });

  const opened = await Promise.all(
    pools.map((pool) => isTaken(openPostgresJournal(pool, () => "history", fail))),
  );

  expect(opened.every(Boolean) ? "all are open" : "one could not open").toBe("all are open");
});

test("a user without special rights can open the journal in a database of its own", async () => {
  const database = await cluster.newDatabase();
  const client = new pg.Client(cluster.at(database));

  await client.connect();
  await client.query(`CREATE ROLE plain LOGIN; ALTER DATABASE ${database} OWNER TO plain`);

  const pool = new pg.Pool({ ...poolTimes, ...cluster.at(database), user: "plain" });

  onTestFinished(async () => {
    await pool.end();
    await client.end();
    await cluster.drop(database);
  });
  await openPostgresJournal(pool, () => "history", fail);

  const { journal, batch } = await claimed(await openPostgresJournal(pool, () => "history", fail));

  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
  expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2");
});

test("a server of the tests goes away with its folder when the test is killed", async () => {
  const child = fork(join(import.meta.dirname, "cluster-process.ts"));
  const [folder] = parse(tuple([string()]), (await once(child, "message")).slice(0, 1));
  const [pid] = (await readFile(join(folder, "data/postmaster.pid"), "utf8")).split("\n");

  child.kill("SIGKILL");
  await expect.poll(() => existsSync(folder), { timeout: patience.lockMs }).toBe(false);
  expect(() => process.kill(Number(pid), 0)).toThrow("ESRCH");
});

async function follow(client: pg.Client, number: number): Promise<void> {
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
    await expect.poll(following).toBe(number - 1);
  });
  copy.query(`START_REPLICATION PHYSICAL ${xlogpos}`).catch(() => {});
  await expect.poll(following).toBe(number);
}

test("a database that is refused stays as it was", async () => {
  const database = await cluster.newDatabase();
  const client = new pg.Client(cluster.at(database));

  await client.connect();
  await client.query(`ALTER DATABASE ${database} SET synchronous_commit = off`);

  const pool = new pg.Pool({ ...cluster.at(database), ...poolTimes });

  onTestFinished(async () => {
    await pool.end();
    await client.end();
  });
  await expect(
    openPostgresJournal(
      pool,
      () => "history",
      () => {},
    ),
  ).rejects.toThrow("Turn it on");

  const { rows } = await client.query("SELECT to_regnamespace('sanguine')::text AS found");

  expect(rows).toEqual([{ found: null }]);
});

const startOn = async (database: string): Promise<string> => {
  const pool = new pg.Pool({ ...cluster.at(database), ...poolTimes });

  try {
    await openPostgresJournal(pool, () => "history", fail);

    return "opened";
  } catch (error) {
    return parse(object({ message: string() }), error).message;
  } finally {
    await pool.end();
  }
};

const whatIsIn = async (client: pg.Client) => {
  const { rows } = await client.query<{ name: string; text: string }>(`
    SELECT c.relname AS name, c.relfilenode::text AS text FROM pg_class c
    WHERE c.relnamespace = to_regnamespace('sanguine')
    UNION ALL
    SELECT p.proname, p.xmin || p.prosrc FROM pg_proc p
    WHERE p.pronamespace = to_regnamespace('sanguine')
    ORDER BY 1
  `);

  return rows;
};

const other = (version: string): string =>
  `the tables of the journal in this database have the version ${version}, and this server needs 10. They are from an older release. Start with a new database, or go on with the older release. Nothing was changed`;

test("a database with tables of another version is refused, and stays as it was", async () => {
  const { store, client } = await opened();

  expect(await startOn(store.database), "its own version").toBe("opened");

  for (const [change, why] of [
    [
      "UPDATE sanguine.journal SET version = 12, oldest = 11",
      "a newer release has moved the tables of the journal in this database on to the version 12, and they take no server below 11. This one has 10. Start the newer release again. Nothing was changed",
    ],
    ["UPDATE sanguine.journal SET version = 0, oldest = 0; DROP TABLE sanguine.edit", other("0")],
    [
      "ALTER TABLE sanguine.journal DROP COLUMN oldest; UPDATE sanguine.journal SET version = 9",
      other("9"),
    ],
    ["DELETE FROM sanguine.journal", other("none")],
    ["DROP TABLE sanguine.journal", other("none")],
  ] as const) {
    await client.query(change);

    const before = await whatIsIn(client);

    expect(await startOn(store.database)).toBe(why);
    expect(await whatIsIn(client), change).toEqual(before);
  }
});

test("a server starts beside a newer release when the tables still take it, and leaves the functions", async () => {
  const { store, client, batch } = await opened();

  await client.query(`
    UPDATE sanguine.journal SET version = 11;
    CREATE OR REPLACE FUNCTION sanguine.renew(in_canvas text, in_history text, in_fence bigint)
    RETURNS boolean LANGUAGE sql AS 'SELECT true'
  `);

  const before = await whatIsIn(client);

  expect(await startOn(store.database)).toBe("opened");
  expect(await whatIsIn(client)).toEqual(before);

  const journal = await store.open("canvas");

  expect(await journal.commit(batch)).toMatchObject({ tag: "stored" });
});

test("a table of somebody else in the schema stops nothing", async () => {
  const database = await cluster.newDatabase();
  const pool = new pg.Pool({ ...cluster.at(database), ...poolTimes });

  onTestFinished(async () => {
    await pool.end();
    await cluster.drop(database);
  });
  await pool.query("CREATE SCHEMA sanguine; CREATE TABLE sanguine.notes (note text)");

  const answer = whyNot(openPostgresJournal(pool, () => "history", fail).then(() => "opened"));

  expect(await answer).toBe('"opened"');
});

test("a change of the schema or of a format gives it a new version", async () => {
  const { client } = await opened();
  const { rows } = await client.query("SELECT version FROM sanguine.journal");
  const [row] = parse(array(object({ version: number() })), rows);

  expect(`${row?.version} for ${await formatsInUse()}: ${digestOf(schema)}`).toBe(
    "10 for entries of format 6 and snapshots of format 2: 06a0b77f54983ec3",
  );
});

test("a journal says once when the settings alone do not stop an old primary", async () => {
  const { store, client } = await opened();

  await client.query(`ALTER DATABASE ${store.database} SET synchronous_commit = off`);

  const late = new pg.Pool({ ...cluster.at(store.database), ...poolTimes });

  onTestFinished(() => late.end());
  await waitForCopies(client, late, "a, b");

  try {
    await expect(
      openPostgresJournal(late, () => "history", fail),
      "a database that is refused anyway",
    ).rejects.toThrow("because synchronous_commit is off");
  } finally {
    await waitForCopies(client, late, "");
  }

  const saidWith = async (names: string, confirms = "on"): Promise<string> => {
    const said: Array<string> = [];

    await client.query(`ALTER DATABASE ${store.database} SET synchronous_commit = ${confirms}`);

    const pool = new pg.Pool({
      ...poolTimes,
      ...cluster.at(store.database),
      application_name: "opens",
    });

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

    await takes(journal, "canvas");
    await takes(journal, "canvas");

    return said
      .map((message) => message.replace(/^.*take its place: (\d+).* a save: (\d+) .*$/, "$2 of $1"))
      .join(", ");
  };

  expect(await saidWith(""), "no copy").toBe("");
  expect(await saidWith("a"), "the only copy").toBe("");
  expect(await saidWith("ANY 2 (a, b)"), "both").toBe("");
  expect(await saidWith("ANY 1 (a, b)"), "one of two").toBe("1 of 2");
  expect(await saidWith("a, b"), "the first of two").toBe("1 of 2");
  expect(await saidWith('ANY 1 ("a""b, c")'), "one odd name").toBe("");
  expect(await saidWith("a", "local"), "nobody waits").toBe("0 of 1");
  await follow(client, 1);
  expect(await saidWith(""), "a copy that need not confirm").toBe("0 of 1");
  expect(await saidWith("a"), "the only copy, and it follows").toBe("");
  await follow(client, 2);
  expect(await saidWith("a"), "a second copy that is not in the list").toBe("1 of 2");
});

const heldEdit = { madeAt: 1, random: new Uint8Array(16) };

for (const [what, ask, before, after] of [
  ["a read", whatItReads, "1: 1; 2: 2", "1: 1; 2: 2; 3: 1; 4: 2"],
  [
    "a search",
    async (journal: Journal, from: Batch): Promise<string> => {
      const { canvas, log, history } = from;
      const finding = await journal.find({ canvas, log, history }, [heldEdit]);

      return finding.tag === "found"
        ? `${finding.edits[0]?.position ?? "nothing"} up to ${finding.head}`
        : finding.tag;
    },
    "nothing up to 2",
    "3 up to 4",
  ],
] as const) {
  test(`${what} that began before a batch gives nothing of it, also when it ends after it`, async () => {
    const { store, journal, batch, client } = await opened();

    const pool = new pg.Pool({
      ...cluster.at(store.database),
      ...poolTimes,
      application_name: "reads",
    });

    onTestFinished(() => pool.end());

    const reader = await openPostgresJournal(pool, () => "history", fail);
    const digest = new Uint8Array(32);
    const edits = [{ ...heldEdit, position: 3, digest }];

    await journal.commit(batch);
    await client.query(`
      CREATE OR REPLACE FUNCTION sanguine.start_of(in_canvas text, in_log text, in_head bigint)
      RETURNS bigint LANGUAGE plpgsql STABLE AS $$
      BEGIN
        PERFORM pg_advisory_xact_lock_shared(4);
        RETURN 1;
      END $$;
      SELECT pg_advisory_lock(4);
    `);

    const asking = ask(reader, batch);

    await pidOf(client, "reads", true);
    expect(
      await journal.commit({ ...batch, batchId: "the next", expectedHead: 2, edits }),
      "a batch between the head and the rest",
    ).toEqual({ tag: "stored", head: 4 });
    await client.query("SELECT pg_advisory_unlock_all()");
    expect(await asking, "the answer that was held").toBe(before);
    expect(await ask(reader, batch), "an answer after it").toBe(after);
  });
}

test("one canvas that hangs costs no other canvas its claim", async () => {
  const { journal, batch, client } = await opened();

  const others = await Promise.all(
    Array.from({ length: 50 }, async (_, index) => {
      const canvas = `another canvas ${index}`;

      return { ...batch, canvas, fence: (await takes(journal, canvas)).fence };
    }),
  );

  await holdAt(client, "with the lock");

  const hanging = journal.commit(batch);

  await expect
    .poll(async () => {
      const { rowCount } = await client.query(
        "SELECT FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
      );

      return rowCount;
    })
    .toBe(1);
  expect(await journal.extend([batch, ...others])).toEqual(["busy", ...others.map(() => "held")]);
  expect(await journal.extend([{ ...batch, fence: 0 }]), "an old fence").toEqual(["lost"]);
  await client.query("SELECT pg_advisory_unlock_all()");
  expect(await hanging).toEqual({ tag: "stored", head: 2 });
  expect(await journal.extend([batch]), "when it is stored").toEqual(["held"]);
});

test("a claim that waits for a batch names the head after it", async () => {
  const { store, journal, batch, client } = await opened();

  const other = new pg.Pool({
    ...poolTimes,
    ...cluster.at(store.database),
    application_name: "the next owner",
  });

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

  let isClaimed = false;

  const claim = takes(next, "canvas").finally(() => {
    isClaimed = true;
  });

  await expect
    .poll(async () => {
      const { rowCount } = await watcher.query(
        "SELECT FROM pg_stat_activity WHERE application_name = 'the next owner' AND wait_event_type = 'Lock'",
      );

      return isClaimed || rowCount === 1;
    })
    .toBe(true);
  expect(isClaimed ? "at once" : "it waits", "a claim during a batch").toBe("it waits");
  await client.query("SELECT pg_advisory_unlock_all()");
  expect(await answer).toEqual({ tag: "stored", head: 2 });
  expect(await claim).toEqual({
    ...{ history: "history", fence: batch.fence + 1, head: 2, earlier: [], wasFree: false },
  });
});

for (const [end, call] of [
  ["cancels", "pg_cancel_backend"],
  ["ends", "pg_terminate_backend"],
] as const) {
  test(`somebody ${end} the wait for a copy of the database: the answer is unknown`, async () => {
    const { store, client } = await opened();

    const pool = new pg.Pool({
      ...poolTimes,
      ...cluster.at(store.database),
      application_name: "waits",
      max: 2,
    });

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

test("after a restart a save is there without a standby, and no call that writes confirms it", async () => {
  const other = await startCluster(tools.postgres);

  onTestFinished(() => other.stop());

  const pool = new pg.Pool({
    ...{ ...other.at(await other.newDatabase()), ...poolTimes },
    application_name: "waits",
  });

  const newClient = async (): Promise<pg.Client> => {
    const client = new pg.Client(other.at("postgres"));

    client.on("error", () => {});
    await client.connect();
    onTestFinished(() => client.end());

    return client;
  };

  onTestFinished(() => pool.end());

  const { journal, batch: first } = await claimed(
    await openPostgresJournal(pool, () => "history", fail),
  );

  const edit = { madeAt: 0, random: new Uint8Array(16), position: 1, digest: new Uint8Array(32) };
  const batch = { ...first, edits: [edit] };
  const next = { ...batch, batchId: "the next", expectedHead: 2 };

  await (await newClient()).query("ALTER SYSTEM SET synchronous_standby_names = 'nobody'");
  await other.restart();

  const before = await newClient();
  const answer = journal.commit(batch);

  await expect
    .poll(async () => {
      const { rowCount } = await before.query(
        "SELECT FROM pg_stat_activity WHERE application_name = 'waits' AND wait_event = 'SyncRep'",
      );

      return rowCount;
    })
    .toBe(1);
  expect(`it reads "${await whatItReads(journal, batch)}"`, "while it waits").toBe('it reads ""');
  await other.restart();
  expect(await answer, "the save").toEqual({ tag: "unknown" });
  expect(await whatTheOwnerReads(journal, batch), "after the restart").toBe("1: 1; 2: 2");

  const client = await newClient();

  const without = (ask: () => Promise<Answer | string>) => unconfirmed(client, "waits", ask);

  const said = {
    again: await without(() => journal.commit(batch)),
    known: await without(() => journal.commit(next)),
    renewal: await without(() => journal.renew(batch)),
    extension: await without(() => journal.extend([batch]).then(String)),
    claim: await without(() =>
      journal.claim("canvas", "a", "1", { tag: "stop" }).then(({ tag }) => tag),
    ),
    return: await without(() =>
      journal.giveBack({ ...batch, fence: batch.fence + 1 }, true).then(() => "given back"),
    ),
  };

  expect(said, "without a standby").toEqual({
    ...{ again: { tag: "unknown" }, known: { tag: "unknown" } },
    ...{ renewal: "no answer", extension: "no answer" },
    ...{ claim: "no answer", return: "no answer" },
  });
});

test("writes that wait for a standby stop the others and no read, until it confirms", async () => {
  const { store, client } = await opened();

  const pool = new pg.Pool({
    ...cluster.at(store.database),
    ...poolTimes,
    ...{ application_name: "many", max: lateWrites.most + 2 },
  });

  onTestFinished(() => pool.end());

  const journal = await openPostgresJournal(pool, () => "history", fail);
  const { batch } = await claimed(journal);

  const local = new pg.Pool({
    ...{ ...cluster.at(store.database), ...poolTimes },
    options: "-c synchronous_commit=local",
  });

  onTestFinished(() => local.end());

  const alone = await claimed(await openPostgresJournal(local, () => "history", fail), "alone");

  const others = await Promise.all(
    Array.from({ length: lateWrites.most }, async (_, index) => {
      const canvas = `another canvas ${index}`;

      return { ...batch, canvas, fence: (await takes(journal, canvas)).fence };
    }),
  );

  const write = (batches: typeof others, waiting: number): Promise<void> => {
    batches.forEach((each) => void journal.commit(each));

    return expect
      .poll(
        async () => {
          const { rowCount } = await client.query(
            "SELECT FROM pg_stat_activity WHERE application_name = 'many' AND wait_event = 'SyncRep' AND query_start < clock_timestamp() - $1 * interval '1 ms'",
            [lateWrites.afterMs],
          );

          return rowCount;
        },
        { timeout: patience.lockMs },
      )
      .toBe(waiting);
  };

  await waitForCopies(client, pool, "nobody");

  try {
    await write(others.slice(1), lateWrites.most - 1);
    await write(others.slice(0, 1), lateWrites.most);
    expect(await journal.commit(batch), "one more save").toEqual({
      ...{ tag: "failed", reason: "unavailable" },
    });
    expect(await whyNot(journal.renew(batch)), "a renewal").toContain("no other write begins");
    expect(await whyNot(journal.claim("canvas", "a", "1")), "a claim").toContain(
      "no other write begins",
    );
    expect(await whatItReads(journal, batch), "a read").toBe("");
    expect(await alone.journal.commit(alone.batch), "a save that waits for nobody").toEqual({
      ...{ tag: "stored", head: 2 },
    });
  } finally {
    await waitForCopies(client, pool, "");
  }

  const again = await Promise.all([batch, ...others].map((each) => journal.commit(each)));

  expect(new Set(again.map((answer) => JSON.stringify(answer)))).toEqual(
    new Set([JSON.stringify({ tag: "stored", head: 2 })]),
  );
});

test("a server whose copies never confirm holds no claim and stores nothing, also when asked again", async () => {
  const { store, client } = await opened();

  const pool = new pg.Pool({
    ...poolTimes,
    ...cluster.at(store.database),
    application_name: "alone",
    max: 2,
  });

  const { journal, batch: first } = await claimed(
    await openPostgresJournal(pool, () => "history", fail),
  );

  const batch = {
    ...first,
    edits: [{ madeAt: 0, random: new Uint8Array(16), position: 1, digest: new Uint8Array(32) }],
  };

  onTestFinished(() => pool.end());
  await waitForCopies(client, pool, "nobody");

  try {
    expect(await unconfirmed(client, "alone", () => journal.renew(batch))).toBe("no answer");
    expect(await unconfirmed(client, "alone", () => journal.commit(batch))).toEqual({
      tag: "unknown",
    });
    expect(await whatTheOwnerReads(journal, batch), "the batch is there").toBe("1: 1; 2: 2");
    expect(
      await unconfirmed(client, "alone", () => journal.commit(batch)),
      "the same batch again",
    ).toEqual({ tag: "unknown" });
    expect(
      await unconfirmed(client, "alone", () =>
        journal.commit({ ...batch, batchId: "the next", expectedHead: 2 }),
      ),
      "another batch with the same edit",
    ).toEqual({ tag: "unknown" });
  } finally {
    await waitForCopies(client, pool, "");
  }

  expect(await journal.renew(batch), "when nobody has to confirm").toBe("held");
  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
});

test("a connection that the server ends during a commit leaves the answer unknown", async () => {
  const { store, client } = await opened();

  const pool = new pg.Pool({
    ...poolTimes,
    ...cluster.at(store.database),
    application_name: "is ended",
  });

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

test("two servers that delete leftovers at once each find another one", async () => {
  const { store, client, journal, batch } = await opened();
  const snapshots = await store.open("canvas");

  await journal.commit(batch);
  await snapshots.beginSnapshot(batch, "a", 2);

  for (const number of [0, 1, 2]) {
    await snapshots.writePart({ canvas: "canvas", name: "a", number, bytes: bytes(1) });
  }

  await snapshots.removeSnapshot(batch, "a", "damaged");
  await client.query("BEGIN");
  await client.query("SELECT sanguine.delete_leftover('canvas')");
  expect(await snapshots.deleteLeftover("canvas")).toEqual({ tag: "deleted" });
  await client.query("COMMIT");
  expect(await snapshots.deleteLeftover("canvas")).toEqual({ tag: "deleted" });
  expect(await snapshots.deleteLeftover("canvas")).toEqual({ tag: "nothing_left" });
});

test("a part that comes while its snapshot is published changes nothing in it", async () => {
  const { store, client } = await opened();
  const name = "a late part";
  const pool = new pg.Pool({ ...poolTimes, ...cluster.at(store.database), application_name: name });

  onTestFinished(() => pool.end());

  const journal = await openPostgresJournal(pool, () => "history", fail);
  const { batch } = await claimed(journal);
  const part = { canvas: "canvas", name: "a", number: 0, bytes: bytes(1) };

  await journal.commit(batch);
  await journal.beginSnapshot(batch, "a", 2);
  await journal.writePart(part);
  await client.query("BEGIN");
  await client.query("SELECT sanguine.publish_snapshot('canvas', $1, $2, 'a', 1)", [
    ...[batch.history, batch.fence],
  ]);

  const late = journal.writePart({ ...part, bytes: bytes(2) });

  try {
    await pidOf(client, name, true);
  } finally {
    await client.query("COMMIT");
  }

  expect(await late).toEqual({ tag: "not_now" });
  expect(await journal.readPart(batch, "a", 0)).toEqual({
    tag: "part",
    bytes: Buffer.from(bytes(1)),
  });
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
