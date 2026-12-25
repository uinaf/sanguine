import { setTimeout as sleep } from "node:timers/promises";

import pg from "pg";
import { expect, onTestFinished, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import { tools } from "../../../tools/toolchain.ts";
import type { Answer, ClaimingJournal, Done, Finding, Reading, Snapshots } from "../src/journal.ts";
import { openPostgresJournal } from "../src/postgres.ts";
import { patience, poolTimes } from "./budget.ts";
import { type Cluster, startCluster } from "./cluster.ts";
import { fail, unconfirmed } from "./postgres-store.ts";
import { bytes, claimed, whatItReads } from "../../testing/src/suite.ts";
import { takes } from "../../testing/src/takes.ts";

type Address = ReturnType<Cluster["at"]>;

type Opening = { max?: number; report?: (problem: Error) => void };

async function openAt(
  address: Address,
  name: string,
  { max = 10, report = fail }: Opening = {},
): Promise<ClaimingJournal & Snapshots> {
  const pool = new pg.Pool({ ...address, ...poolTimes, application_name: name, max });

  onTestFinished(() => pool.end());

  return openPostgresJournal(pool, () => "history", report);
}

const whatItIs = (answer: Reading | Finding): string =>
  answer.tag === "entries" ? `${answer.entries.length} entries` : answer.tag;

async function startThree(mustConfirm: 1 | 2, opening: Opening = {}) {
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
  await client.query(`ALTER SYSTEM SET synchronous_standby_names = 'ANY ${mustConfirm} (a, b)'`);
  await client.query("SELECT pg_reload_conf()");
  await expect
    .poll(async () => {
      const { rowCount } = await client.query(
        "SELECT FROM pg_stat_replication WHERE sync_state = 'quorum' AND state = 'streaming'",
      );

      return rowCount;
    })
    .toBe(2);

  const old = await openAt(cluster.at(database), "the old server", opening);

  return {
    ...{ client, old, address: cluster.at(database) },
    ...(await claimed(old)),
    failOver: async () => {
      await first.promote();

      return openAt(first.at(database), "the new server");
    },
  };
}

test("after a failover the old primary confirms nothing, and the new one has each saved edit", async () => {
  const { client, old, batch, failOver } = await startThree(2);
  const later = { ...batch, batchId: "later", expectedHead: 2, entries: [bytes(3)] };

  const alone = (ask: () => Promise<Answer | string>) => unconfirmed(client, "the old server", ask);

  expect(await old.commit(batch)).toEqual({ tag: "stored", head: 2 });

  const next = await failOver();

  expect({
    again: await alone(() => old.commit(batch)),
    save: await alone(() => old.commit(later)),
    renewal: await alone(() => old.renew(batch)),
    extension: await alone(() => old.extend([batch]).then(String)),
    claim: await alone(() => old.claim("canvas", "a", "1", { tag: "stop" }).then(({ tag }) => tag)),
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

test("when one standby is enough, the old primary confirms a save that the new one never gets", async () => {
  const reports: Array<string> = [];

  const { old, batch, failOver } = await startThree(1, {
    report: ({ message }) => {
      reports.push(message);
    },
  });

  expect(reports, "what the journal says about it").toHaveLength(1);
  expect(await old.commit(batch)).toEqual({ tag: "stored", head: 2 });

  const next = await failOver();
  const later = { ...batch, batchId: "later", expectedHead: 2, entries: [bytes(3)] };

  expect(await old.commit(later), "from the old primary").toEqual({ tag: "stored", head: 3 });
  expect((await takes(next, "canvas")).head, "in the new one").toBeLessThan(3);
});

test("a follower gets no entry and no history that a failover loses", async () => {
  const { client, old, batch, address, failOver } = await startThree(2);
  const later = { ...batch, batchId: "later", expectedHead: 2, entries: [new Uint8Array()] };
  const follower = await openAt(address, "a follower");
  const place = { canvas: "canvas", log: "", history: batch.history };
  const follows = () => follower.read(place, 2).then(whatItIs);
  const alone = (ask: () => Promise<Answer | string>) => unconfirmed(client, "a follower", ask);

  expect(await old.commit(batch)).toEqual({ tag: "stored", head: 2 });
  expect(await whatItReads(follower, batch), "saved entries").toBe("1: 1; 2: 2");

  const next = await failOver();

  expect(await follows(), "nothing new needs no standby").toBe("0 entries");
  await expect(follower.read({ ...place, canvas: "new" }, 0)).rejects.toThrow("nobody has claimed");
  expect(await unconfirmed(client, "the old server", () => old.commit(later))).toEqual({
    tag: "unknown",
  });
  expect(await alone(follows), "an empty entry").toBe("no answer");
  expect(await alone(() => follower.find(place, []).then(whatItIs)), "a search").toBe("no answer");

  await client.query("SET synchronous_commit = local");
  await client.query(
    "UPDATE sanguine.canvas SET history = 'second', earlier = '{history}', back_to = '{0}'",
  );
  expect(await alone(follows), "another history").toBe("no answer");
  expect(await next.read(place, 2).then(whatItIs), "from the new primary").toBe("0 entries");
});

test("no step of a snapshot counts without a standby, also when it is sent again", async () => {
  const { client, old, batch, address, failOver } = await startThree(2);
  const follower = await openAt(address, "a follower");
  const place = { canvas: "canvas", history: batch.history };
  const part = { canvas: "canvas", name: "a", number: 0, bytes: bytes(1) };

  const steps: Array<[string, () => Promise<Done>]> = [
    ["begin", () => old.beginSnapshot(batch, "a", 2)],
    ["write", () => old.writePart(part)],
    ["publish", () => old.publishSnapshot(batch, "a", 1)],
    ["judge", () => old.storeVerdict(batch, "a", true)],
    ["remove", () => old.removeSnapshot(batch, "a", "damaged")],
    ["allow", () => old.allowSnapshots(batch, ["a"])],
    ["allow in another history", () => old.allowSnapshots({ ...place, history: "b" }, ["a"])],
  ];

  expect(await old.commit(batch)).toEqual({ tag: "stored", head: 2 });

  const next = await failOver();
  const states: Array<string> = [];

  for (const [name, step] of steps) {
    for (const time of ["first", "second"]) {
      expect(
        await unconfirmed(client, "the old server", step),
        `${name}, the ${time} time`,
      ).toEqual({ tag: "unknown" });
    }

    const list = await old.listSnapshots(batch);

    states.push(list.tag === "snapshots" ? list.snapshots.map(({ state }) => state).join() : "");
  }

  expect(
    await unconfirmed(client, "the old server", () => old.deleteLeftover("canvas")),
    "the only part goes",
  ).toEqual({ tag: "unknown" });
  expect(
    await unconfirmed(client, "the old server", () => old.deleteLeftover("canvas")),
    "nothing is left, and no standby knows it",
  ).toEqual({ tag: "unknown" });
  expect(states, "what the old primary has").toEqual([
    ...["", "", "stored", "checked", "", "", ""],
  ]);
  expect(
    await unconfirmed(client, "a follower", async () => (await follower.listSnapshots(place)).tag),
  ).toBe("no answer");
  expect(await next.listSnapshots(place), "in the new primary").toMatchObject({ snapshots: [] });
});

test("an owner reads while its writes wait for a standby", async () => {
  const { client, old, batch, address, failOver } = await startThree(2);
  const small = await openAt(address, "a small pool", { max: 3 });

  const others = await Promise.all(
    ["1", "2", "3", "4"].map(async (canvas) => (await claimed(small, canvas)).batch),
  );

  expect(await old.commit(batch)).toEqual({ tag: "stored", head: 2 });
  await failOver();

  let isDone = false;

  const answers = Promise.all(others.map((each) => small.commit(each))).finally(() => {
    isDone = true;
  });

  await expect
    .poll(async () => {
      const { rowCount } = await client.query(
        "SELECT FROM pg_stat_activity WHERE application_name = 'a small pool' AND wait_event = 'SyncRep'",
      );

      return rowCount;
    })
    .toBe(2);

  const start = performance.now();
  const reading = await small.read(batch, 0).then(whatItIs, String);

  expect(`${reading} ${performance.now() - start < 1000 ? "at once" : "late"}`).toBe(
    "2 entries at once",
  );

  while (!isDone) {
    await client.query(
      "SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE application_name = 'a small pool' AND wait_event = 'SyncRep'",
    );
    await sleep(patience.betweenMs);
  }

  expect(await answers, "nobody calls one of them saved").toEqual(
    others.map(() => ({ tag: "unknown" })),
  );
});
