import { DatabaseSync } from "node:sqlite";

import { instance, nullable, number, parse, pipe, record, string, transform, union } from "valibot";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";

import { bytes, claimed, isTaken, testJournal, testJournalPages } from "../../testing/src/suite.ts";
import { eachEntryBytes, objectPartBytes } from "../src/budget.ts";
import { type ObjectStorage, openObjectClients, openObjectJournal } from "../src/object.ts";
import { objectStores } from "./object/store.ts";
import { type Objects, startObjects } from "./object/workerd.ts";
import { testSnapshots } from "./snapshot-suite.ts";

let objects: Objects;

beforeAll(async () => {
  objects = await startObjects();
});

afterAll(() => objects.stop());

const stores = objectStores(() => objects);

testJournal(stores);

testJournalPages(stores, objectPartBytes);

testSnapshots(stores);

const Column = nullable(
  union([
    string(),
    number(),
    pipe(
      instance(Uint8Array),
      transform((blob) => new Uint8Array(blob).buffer),
    ),
  ]),
);

function newStorage() {
  const database = new DatabaseSync(":memory:");

  const state = {
    isReplaced: false,
    isDiskGone: false,
    getsFromMemory: false,
    rows: 0,
    isPutRefused: false,
    size: 0,
  };

  const written: Array<string> = [];

  const requireCurrent = () => {
    if (state.isReplaced) {
      throw new Error("this instance is not the object any more");
    }
  };

  const storage: ObjectStorage = {
    sql: {
      get databaseSize() {
        return state.size;
      },
      exec: (sql, ...values) => {
        if (sql.includes("CREATE TABLE")) {
          database.exec(sql);

          return [];
        }

        if (sql.includes("SELECT position, entry FROM entry")) {
          const rows = database.prepare(sql).iterate(...values);

          return rows.map((row) => {
            state.rows += 1;

            return parse(record(string(), Column), row);
          });
        }

        return database
          .prepare(sql)
          .all(...values)
          .map((row) => parse(record(string(), Column), row));
      },
    },
    transactionSync: (work) => work(),
    get: async () => {
      if (!state.getsFromMemory) {
        requireCurrent();
      }

      return undefined;
    },
    put: async (_, value) => {
      if (state.isPutRefused) {
        throw new Error("nothing can be written");
      }

      written.push(value);
    },
    sync: async () => {
      requireCurrent();

      if (state.isDiskGone) {
        throw new Error("the disk did not take it");
      }
    },
  };

  return { storage, state, written };
}

test("an instance that another one replaced has lost its claim, and answers no question", async () => {
  const { storage, state } = newStorage();
  const journal = openObjectJournal(storage, () => "history");
  const { batch } = await claimed(journal);
  const clients = openObjectClients(storage);

  await journal.commit(batch);
  await clients.remember("canvas", "1", { id: "ann" });
  expect(await journal.renew(batch)).toBe("held");

  const questions = () => [
    journal.read(batch, 0),
    journal.find(batch, []),
    journal.listSnapshots(batch),
    clients.knows("canvas", "1", { id: "ann" }),
  ];

  expect(await Promise.all(questions().map(isTaken))).toEqual([true, true, true, true]);
  state.isReplaced = true;
  expect(await journal.renew(batch)).toBe("lost");
  expect(await isTaken(journal.renew({ ...batch, canvas: "a\0" })), "a bad name").toBe(false);
  expect(await Promise.all(questions().map(isTaken))).toEqual([false, false, false, false]);
});

test("an object whose tables have moved on has lost its claim, and stores nothing", async () => {
  const { storage } = newStorage();
  const journal = openObjectJournal(storage, () => "history");
  const { batch } = await claimed(journal);

  expect(await journal.renew(batch)).toBe("held");
  storage.sql.exec("UPDATE journal SET version = version + 1, oldest = version + 1");
  expect(await journal.renew(batch), "the only question that its room asks").toBe("lost");
  expect(await journal.commit(batch)).toEqual({ tag: "failed", reason: "unavailable" });
  expect(() => openObjectJournal(storage, () => "history")).toThrow(
    "Start the newer release again",
  );
});

test("only a new write proves that a claim holds, also when the platform answers a question from memory", async () => {
  const { storage, state, written } = newStorage();
  const journal = openObjectJournal(storage, () => "history");
  const { batch } = await claimed(journal);

  state.getsFromMemory = true;
  expect(await journal.renew(batch)).toBe("held");
  expect(await journal.renew(batch)).toBe("held");
  expect(new Set(written).size, "values that differ").toBe(2);
  state.isReplaced = true;
  expect(await journal.renew(batch)).toBe("lost");
});

test.each(["isPutRefused", "isDiskGone"] as const)(
  "a claim whose write fails is lost: %s",
  async (problem) => {
    const { storage, state } = newStorage();
    const journal = openObjectJournal(storage, () => "history");
    const { batch } = await claimed(journal);

    state[problem] = true;
    expect(await journal.renew(batch)).toBe("lost");
    state[problem] = false;
    expect(await journal.renew(batch)).toBe("held");
  },
);

test("what the disk did not take is unknown, and no claim and no client id counts", async () => {
  const { storage, state } = newStorage();
  const journal = openObjectJournal(storage, () => "history");
  const { batch } = await claimed(journal);

  state.isDiskGone = true;
  expect(await journal.commit(batch)).toEqual({ tag: "unknown" });

  const steps = {
    beginSnapshot: journal.beginSnapshot(batch, "a", 1),
    writePart: journal.writePart({ canvas: "canvas", name: "a", number: 0, bytes: bytes(1) }),
    publishSnapshot: journal.publishSnapshot(batch, "a", 1),
    storeVerdict: journal.storeVerdict(batch, "a", true),
    removeSnapshot: journal.removeSnapshot(batch, "a", "damaged"),
    allowSnapshots: journal.allowSnapshots(batch, ["a"]),
    deleteLeftover: journal.deleteLeftover("canvas"),
  };

  for (const [name, step] of Object.entries(steps)) {
    expect(await step, name).toEqual({ tag: "unknown" });
  }

  expect(await isTaken(journal.extend([batch])), "extend").toBe(false);
  expect(await isTaken(journal.giveBack(batch, true)), "giveBack").toBe(false);
  expect(await isTaken(journal.claim("other", "a", "1"))).toBe(false);
  expect(await isTaken(journal.read(batch, 0)), "an entry that is not on the disk").toBe(false);
  expect(await isTaken(openObjectClients(storage).remember("canvas", "1", { id: "ann" }))).toBe(
    false,
  );
});

test("a row above the limit of the platform is too large, and the object goes on with nothing of the batch", async () => {
  const store = await stores.newStore();
  const { journal, batch } = await claimed(await store.open("canvas"));
  const aboveTheLocalLimit = new Uint8Array(17 * 1024 * 1024);

  expect(await journal.commit({ ...batch, entries: [bytes(1), aboveTheLocalLimit] })).toEqual({
    tag: "failed",
    reason: "too_large",
  });
  expect(await journal.read(batch, 0)).toEqual({ tag: "entries", head: 0, entries: [] });
  expect(await journal.commit(batch)).toMatchObject({ tag: "stored" });
});

const limit = 100 * 1024 * 1024;
const reserve = 8 * 1024 * 1024;

test("before an object is full, it takes nothing that grows, and everything else", async () => {
  const { storage, state } = newStorage();
  const journal = openObjectJournal(storage, () => "history", limit);
  const { batch } = await claimed(journal);
  const full = { tag: "failed", reason: "full" };
  const part = { canvas: "canvas", name: "a", number: 0, bytes: bytes(1, 2) };
  const next = { ...batch, expectedHead: 2, batchId: "next", entries: [bytes(1, 2, 3)] };

  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
  expect(await journal.beginSnapshot(batch, "a", 2)).toEqual({ tag: "done" });
  state.size = limit - reserve - 2;
  expect(await journal.commit(next), "one byte too much").toEqual(full);
  expect(await journal.read(batch, 2), "nothing of it").toMatchObject({ head: 2, entries: [] });
  expect(await journal.writePart(part), "exactly full").toEqual({ tag: "done" });

  state.size = limit;
  expect(await journal.writePart(part), "a part that is there").toEqual({ tag: "done" });
  expect(await journal.writePart({ ...part, number: 1 })).toEqual(full);
  expect(await journal.writePart({ ...part, bytes: bytes(1, 2, 3) }), "larger").toEqual(full);
  expect(await journal.commit(batch), "a batch that is there").toEqual({ tag: "stored", head: 2 });
  expect(await journal.commit({ ...next, fence: 0 })).toMatchObject({ tag: "fenced" });
  expect(await journal.commit({ ...next, expectedHead: 1 })).toMatchObject({ tag: "conflict" });
  expect(await journal.renew(batch)).toBe("held");
  expect(await journal.extend([batch])).toEqual(["held"]);
  expect(await journal.publishSnapshot(batch, "a", 1)).toEqual({ tag: "done" });
  expect(await journal.removeSnapshot(batch, "a", "damaged")).toEqual({ tag: "done" });
  expect(await journal.deleteLeftover("canvas")).toEqual({ tag: "deleted" });

  state.size = limit - reserve - 3;
  expect(await journal.commit(next), "with space again").toEqual({ tag: "stored", head: 3 });
});

test("a Stop is stored in the reserve, and only the first batch of its claim", async () => {
  const { storage, state } = newStorage();
  const journal = openObjectJournal(storage, () => "history", limit);

  state.size = limit - reserve / 4 - 1;

  const claim = await journal.claim("canvas", "a", "1", { tag: "stop" });

  if (claim.tag !== "claimed") {
    throw new Error("the claim is not free");
  }

  const batch = {
    ...{ canvas: "canvas", history: claim.history, fence: claim.fence, log: "" },
    ...{ expectedHead: 0, batchId: "stop", entries: [bytes(1)] },
  };

  const full = { tag: "failed", reason: "full" };

  expect(await journal.commit({ ...batch, log: "artifact" }), "another log").toEqual(full);
  expect(await journal.commit({ ...batch, entries: [bytes(1, 2)] }), "too much").toEqual(full);
  expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 1 });
  expect(await journal.commit({ ...batch, expectedHead: 1, batchId: "edit" })).toEqual(full);
});

test("a page can still get a client id when edits do not fit, until half of the reserve is gone", async () => {
  const { storage, state } = newStorage();

  openObjectJournal(storage, () => "history", limit);

  const clients = openObjectClients(storage, limit);

  state.size = limit - reserve;
  expect(await isTaken(clients.remember("canvas", "1", { id: "ann" }))).toBe(true);
  state.size = limit - reserve / 2;
  expect(await isTaken(clients.remember("canvas", "2", { id: "ann" }))).toBe(false);
  expect(await clients.knows("canvas", "1", { id: "ann" })).toBe(true);
});

test("a host that does not name its limit gets the one of the Free plan", async () => {
  const { storage, state } = newStorage();
  const journal = openObjectJournal(storage, () => "history");
  const { batch } = await claimed(journal);

  state.size = 1_000_000_000;
  expect(await journal.commit(batch)).toEqual({ tag: "failed", reason: "full" });
  expect(await isTaken(openObjectClients(storage).remember("canvas", "1", { id: "ann" }))).toBe(
    false,
  );
});

test.each([0, reserve, Number.NaN, Number.POSITIVE_INFINITY, limit + 0.5])(
  "an object of %d bytes is refused at the start",
  (bytesOfOne) => {
    const { storage } = newStorage();

    expect(() => openObjectJournal(storage, () => "history", bytesOfOne)).toThrow(
      "an object needs a whole number above 8388608 bytes",
    );
  },
);

test("a page of 10,000 entries of one length stops before it holds them all", async () => {
  for (const length of [0, 1]) {
    const { storage, state } = newStorage();
    const journal = openObjectJournal(storage, () => "history");
    const { batch } = await claimed(journal);
    const count = 10_000;
    const entry = new Uint8Array(length);

    expect(
      await journal.commit({ ...batch, entries: Array.from({ length: count }, () => entry) }),
      `entries of ${length} bytes`,
    ).toEqual({ tag: "stored", head: count });

    const reading = await journal.read(batch, 0);
    expect(state.rows, "rows taken from SQLite").toBe(Math.ceil(65_536 / (length + 210)));

    if (reading.tag !== "entries") {
      throw new Error(`the read gave ${reading.tag}`);
    }

    const charge = reading.entries.reduce(
      (sum, { entry }) => sum + entry.length + eachEntryBytes,
      0,
    );

    expect(reading.entries.length, `entries of ${length} bytes`).toBe(
      Math.ceil(objectPartBytes / (length + eachEntryBytes)),
    );
    expect(
      reading.entries
        .slice(0, -1)
        .reduce((sum, { entry }) => sum + entry.length + eachEntryBytes, 0),
      `the rows before the crossing row of ${length}-byte entries`,
    ).toBeLessThan(objectPartBytes);
    expect(charge, `the crossing row of ${length}-byte entries`).toBeGreaterThanOrEqual(
      objectPartBytes,
    );
  }
});

test("two adjacent pages each keep a whole 4 MiB entry after the last small row", async () => {
  const { storage } = newStorage();
  const journal = openObjectJournal(storage, () => "history");
  const { batch } = await claimed(journal);
  const small = new Uint8Array(65_536 - 210 - 1);
  const large = new Uint8Array(4 * 1024 * 1024);
  const entries = [small, large, small, large];
  expect(await journal.commit({ ...batch, entries })).toEqual({ tag: "stored", head: 4 });

  const cached = await journal.read(batch, 0);
  const incoming = await journal.read(batch, 2);
  let total = 0;

  for (const page of [cached, incoming]) {
    if (page.tag !== "entries") {
      throw new Error(`the read gave ${page.tag}`);
    }

    expect(page.entries.map(({ entry }) => entry.length)).toEqual([small.length, large.length]);
    total += page.entries.reduce((sum, { entry }) => sum + entry.length + 210, 0);
  }

  expect(total).toBe(2 * (65_535 + 4 * 1024 * 1024 + 210));
});

test("a part of a log in an object ends at 64 KiB", async () => {
  const { storage } = newStorage();
  const journal = openObjectJournal(storage, () => "history");
  const { batch } = await claimed(journal);
  const small = Array.from({ length: 10 }, () => new Uint8Array(16 * 1024));

  await journal.commit({ ...batch, entries: [...small, new Uint8Array(1024 * 1024)] });

  const lengthAfter = async (after: number) => {
    const reading = await journal.read(batch, after);

    return reading.tag === "entries" ? [reading.head, reading.entries.length] : reading;
  };

  expect(await lengthAfter(0)).toEqual([11, 4]);
  expect(await lengthAfter(10), "the first entry fills the part").toEqual([11, 1]);
});
