import { setImmediate } from "node:timers/promises";

import type { Edit } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { set } from "../../core/test/words.ts";
import type { Kept } from "../src/client.ts";
import { liveTab, newDevice, newPage, sees, type Store, work } from "./harness.ts";

const move = (x: number) => work([set("card", "x", x)]);

const sent = (clientId: string, number: number): Edit => ({
  ...{ clientId, number, digest: new Uint8Array(32).fill(number) },
  changes: [set("card", "x", number)],
});

test("a closed client takes nothing more, and does not touch the record", async () => {
  const { client, device } = await liveTab();

  await client.close();

  const asked = device.asked;

  const said = await client.add(move(64)).then(
    () => "taken",
    (error: unknown) => (Error.isError(error) ? error.message : "no error"),
  );

  expect([said, device.asked - asked]).toEqual(["the canvas is closed", 0]);
});

test("a client that closes reports each change that the device did not keep", async () => {
  const { client, device, problems } = await liveTab();

  device.isFull = true;

  const adding = Promise.allSettled([client.add(move(64)), client.add(move(128))]);

  await client.close();
  await adding;

  expect(problems).toEqual(["the canvas is closed, and the device did not keep 2 changes: "]);
  await client.close();
  expect(problems).toHaveLength(1);
});

test("a page gives its records back only after its last write", async () => {
  const events: Array<string> = [];

  const store: Store = {
    records: new Map(),
    locks: new Set(),
    before: async (name, step) => {
      await setImmediate();

      if (step === "keep") {
        events.push(`writes ${name}`);
      }
    },
    frees: () => {
      events.push("frees");
    },
  };

  const kept: Kept = {
    ...{ clientId: "old", historyId: "history", nextNumber: 2, unseen: [] },
    edits: [{ edit: sent("old", 1), state: "open" }],
  };

  const page = await newPage(store, newDevice(undefined, store));

  store.records.set("closed", kept);
  page.clock.pass(1000);
  await sees(() => page.client.picture().hasMore, true);
  page.clock.pass(1000);
  await page.client.close();

  expect(events.at(-1)).toBe("frees");
  expect(events.filter((event) => event === "frees")).toHaveLength(1);

  const after = events.length;

  await setImmediate();
  await setImmediate();
  expect(events.slice(after)).toEqual([]);
});

test("a page that cannot open gives its record back", async () => {
  let frees = 0;

  const store: Store = {
    records: new Map(),
    locks: new Set(),
    frees: () => {
      frees += 1;
    },
  };

  const opening = newPage(store, newDevice(undefined, store), () =>
    Promise.reject(new Error("there is no core")),
  );

  await expect(opening).rejects.toThrow("there is no core");
  expect(frees).toBe(1);
});
