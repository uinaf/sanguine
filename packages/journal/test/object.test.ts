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
  const state = { isReplaced: false, isDiskGone: false };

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
      if (state.isReplaced) {
        throw new Error("this instance is not the object any more");
      }

      return undefined;
    },
    sync: async () => {
      if (state.isDiskGone) {
        throw new Error("the disk did not take it");
      }
    },
  };

  return { storage, state };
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
  expect(await Promise.all(questions().map(isTaken))).toEqual([false, false, false, false]);
});

test("what the disk did not take is unknown, and no claim and no client id counts", async () => {
  const { storage, state } = newStorage();
  const journal = openObjectJournal(storage, () => "history");
  const { batch } = await claimed(journal);

  state.isDiskGone = true;
  expect(await journal.commit(batch)).toEqual({ tag: "unknown" });
  expect(await journal.beginSnapshot(batch, "a", 1)).toEqual({ tag: "unknown" });
  expect(
    await journal.writePart({ canvas: "canvas", name: "a", number: 0, bytes: bytes(1) }),
  ).toEqual({ tag: "unknown" });
  expect(await isTaken(journal.claim("canvas"))).toBe(false);
  expect(await isTaken(journal.claimFor("other", "a", "1"))).toBe(false);
  expect(await isTaken(journal.read(batch, 0)), "an entry that is not on the disk").toBe(false);
  expect(await isTaken(openObjectClients(storage).remember("canvas", "1", { id: "ann" }))).toBe(
    false,
  );
});
