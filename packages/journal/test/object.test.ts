import { DatabaseSync } from "node:sqlite";

import { instance, nullable, number, parse, pipe, record, string, transform, union } from "valibot";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";

import { bytes, claimed, isTaken, testJournal } from "../../testing/src/suite.ts";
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
    isPutRefused: false,
  };

  const written: Array<string> = [];

  const requireCurrent = () => {
    if (state.isReplaced) {
      throw new Error("this instance is not the object any more");
    }
  };

  const storage: ObjectStorage = {
    sql: {
      exec: (sql, ...values) => {
        if (sql.includes("CREATE TABLE")) {
          database.exec(sql);

          return [];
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
  expect(await isTaken(journal.giveBack(batch)), "giveBack").toBe(false);
  expect(await isTaken(journal.claim("canvas"))).toBe(false);
  expect(await isTaken(journal.claimFor("other", "a", "1"))).toBe(false);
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
