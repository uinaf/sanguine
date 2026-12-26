import { largestName } from "@sanguine.build/core/inside";
import { setImmediate } from "node:timers/promises";

import type { Edit } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { set } from "../../core/test/words.ts";
import type { Kept } from "../src/client.ts";
import { liveTab, newDevice, newPage, newTab, sees, type Store, welcome, work } from "./harness.ts";

const move = (x: number) => work([set("card", "x", x)]);

const sent = (clientId: string, number: number): Edit => ({
  ...{
    clientId,
    number,
    digest: new Uint8Array(32).fill(number),
    run: 0,
    countsIn: "",
    ...largestName,
  },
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

test("a change that comes while the client closes is turned away, and not called lost", async () => {
  const { client, device, problems } = await liveTab();
  const writing = Promise.withResolvers<void>();

  device.slow = writing.promise;

  const first = client.add(move(64));
  const closing = client.close();

  await expect(client.add(move(128))).rejects.toThrow("the canvas is closed");
  writing.resolve();
  await Promise.all([first, closing]);
  expect(problems).toEqual([]);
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

test("a client that closes does not call a change lost that it refused before the device", async () => {
  const device = newDevice();
  const { client, problems } = await newTab(device);

  await expect(client.add(move(64))).rejects.toThrow("the canvas has not loaded yet");
  expect(client.picture().list).toMatchObject([{ reason: "not kept" }]);
  await client.close();
  expect([problems, device.asked]).toEqual([[], 0]);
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

  const page = await newPage(store, newDevice(undefined, store));
  const server = await page.line(0);

  server.tell(welcome());
  await sees(() => page.client.picture().connection, "live");
  events.length = 0;

  const adding = [page.client.add(move(64)), page.client.add(move(128))];

  await page.client.close();
  await Promise.all(adding);
  expect(events.slice(-2)).toEqual(["writes own", "frees"]);
  expect(events.indexOf("frees")).toBe(events.length - 1);
});

test("a page that closes while it takes a closed tab over frees nothing before that ends", async () => {
  const events: Array<string> = [];
  const loading = Promise.withResolvers<void>();

  const kept: Kept = {
    ...{ person: "ann", clientId: "old", historyId: "history", nextNumber: 2, unseen: [] },
    edits: [{ edit: sent("old", 1), state: "open" }],
  };

  const store: Store = {
    records: new Map(),
    locks: new Set(),
    before: async (name, step) => {
      events.push(`${step} ${name}`);

      if (name === "closed" && step === "load") {
        await loading.promise;
      }
    },
    frees: () => {
      events.push("frees");
    },
  };

  const page = await newPage(store, newDevice(undefined, store));

  const server = await page.line(0);

  server.tell(welcome());
  await sees(() => page.client.picture().connection, "live");
  store.records.set("closed", kept);
  page.clock.pass(1000);
  await sees(() => page.client.picture().hasMore, true);
  page.clock.pass(1000);
  await sees(() => events.includes("load closed"), true);

  const closing = page.client.close();

  await setImmediate();
  expect(events).not.toContain("frees");
  loading.resolve();
  await closing;
  expect(events.at(-1)).toBe("frees");
  expect([...store.records.keys()]).toEqual(["own"]);
  expect(store.records.get("own")?.unseen.map(({ edit }) => edit)).toEqual([sent("old", 1)]);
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
