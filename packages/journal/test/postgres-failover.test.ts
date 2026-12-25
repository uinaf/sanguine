import pg from "pg";
import { expect, onTestFinished, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import { tools } from "../../../tools/toolchain.ts";
import type { Answer, ClaimingJournal } from "../src/journal.ts";
import { openPostgresJournal } from "../src/postgres.ts";
import { poolTimes } from "./budget.ts";
import { type Cluster, startCluster } from "./cluster.ts";
import { fail, unconfirmed } from "./postgres-store.ts";
import { bytes, claimed, whatItReads } from "./suite.ts";

type Address = ReturnType<Cluster["at"]>;

async function openAt(address: Address, name: string, max = 10): Promise<ClaimingJournal> {
  const pool = new pg.Pool({ ...address, ...poolTimes, application_name: name, max });

  onTestFinished(() => pool.end());

  return openPostgresJournal(pool, () => "history", fail);
}

async function startThree() {
  const cluster = await startCluster(tools.postgres);

  onTestFinished(() => cluster.stop());

  const database = await cluster.newDatabase();
  const [first, second] = await cluster.startStandbys(["a", "b"]);

  if (first === undefined || second === undefined) {
    throw new Error("there are no two standbys");
  }

  const client = new pg.Client(cluster.at(database));

  client.on("error", () => {});
  await client.connect();
  onTestFinished(() => client.end());
  await client.query("ALTER SYSTEM SET synchronous_standby_names = 'ANY 2 (a, b)'");
  await client.query("SELECT pg_reload_conf()");
  await expect
    .poll(async () => {
      const { rowCount } = await client.query(
        "SELECT FROM pg_stat_replication WHERE sync_state = 'quorum' AND state = 'streaming'",
      );

      return rowCount;
    })
    .toBe(2);

  const old = await openAt(cluster.at(database), "the old server");

  return {
    ...{ client, old, database, address: cluster.at(database) },
    ...(await claimed(old)),
    failOver: async () => {
      await first.promote();

      return openAt(first.at(database), "the new server");
    },
  };
}

test("after a failover the old primary confirms nothing, and the new one has each saved edit", async () => {
  const { client, old, batch, failOver } = await startThree();
  const later = { ...batch, batchId: "later", expectedHead: 2, entries: [bytes(3)] };

  const alone = (ask: () => Promise<Answer | string>) => unconfirmed(client, "the old server", ask);

  expect(await old.commit(batch)).toEqual({ tag: "stored", head: 2 });

  const next = await failOver();

  expect({
    again: await alone(() => old.commit(batch)),
    save: await alone(() => old.commit(later)),
    renewal: await alone(() => old.renew(batch)),
    extension: await alone(() => old.extend([batch]).then(String)),
    claim: await alone(() => old.claim("canvas").then(() => "claimed")),
  }).toEqual({
    ...{ again: { tag: "unknown" }, save: { tag: "unknown" } },
    ...{ renewal: "no answer", extension: "no answer", claim: "no answer" },
  });

  const { batch: own } = await claimed(next);

  expect(own, "the new claim").toMatchObject({ history: "history", fence: 2, expectedHead: 2 });
  expect(await whatItReads(next, own)).toBe("1: 1; 2: 2");
  expect(await next.commit({ ...own, entries: [bytes(4)] })).toEqual({ tag: "stored", head: 3 });
  expect(await whatItReads(next, own)).toBe("1: 1; 2: 2; 3: 4");
});

test("a follower gets no entry that a failover loses", async () => {
  const { client, old, batch, address, failOver } = await startThree();
  const later = { ...batch, batchId: "later", expectedHead: 2, entries: [bytes(3)] };
  const follower = await openAt(address, "a follower");
  const follows = (after: number) => () => whatItReads(follower, batch, after);

  expect(await old.commit(batch)).toEqual({ tag: "stored", head: 2 });
  expect(await follows(0)(), "a saved entry").toBe("1: 1; 2: 2");

  const next = await failOver();

  expect(await follows(2)(), "nothing new needs no standby").toBe("");
  expect(await unconfirmed(client, "the old server", () => old.commit(later))).toEqual({
    tag: "unknown",
  });
  expect(await unconfirmed(client, "a follower", follows(2)), "from the old primary").toBe(
    "no answer",
  );
  expect(await whatItReads(next, batch, 2), "from the new one").toBe("");
});

test("an owner reads while its writes wait for a standby", async () => {
  const { client, old, batch, address, failOver } = await startThree();
  const small = await openAt(address, "a small pool", 3);

  const others = await Promise.all(
    ["1", "2", "3", "4"].map(async (canvas) => (await claimed(small, canvas)).batch),
  );

  expect(await old.commit(batch)).toEqual({ tag: "stored", head: 2 });
  await failOver();

  const answers = others.map((each) => small.commit(each));

  await expect
    .poll(async () => {
      const { rowCount } = await client.query(
        "SELECT FROM pg_stat_activity WHERE application_name = 'a small pool' AND wait_event = 'SyncRep'",
      );

      return rowCount;
    })
    .toBeGreaterThan(0);

  const start = performance.now();
  const reading = await small.read(batch, 0).then(({ tag }) => tag, String);

  expect(`${reading} ${performance.now() - start < 1000 ? "at once" : "late"}`).toBe(
    "entries at once",
  );
  await Promise.all(answers);
});
