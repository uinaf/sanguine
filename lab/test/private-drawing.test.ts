import { expect, test } from "vite-plus/test";

import type { openDevice } from "../../apps/www/src/room/device.ts";
import { visit } from "../../apps/www/test/private-tabs.ts";

declare const device: Awaited<ReturnType<typeof openDevice>>;

const ink = (x: number) => JSON.stringify({ d: "M1 2L3 4", x, y: 0, width: 2, color: "red" });

test("an empty stroke in a group of copies keeps every copy out of the drawing", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const page = await tab();

  await page.evaluate((value) => device.save(null, value), ink(1));
  const before = await page.evaluate(() => device.marks());

  for (const invalid of ["", "bad"]) {
    const result = await page.evaluate(
      async (inks) => {
        const { ids, saved } = device.addAll(inks);
        const shown = device.marks();

        const error = await saved.then(
          () => null,
          (cause: unknown) => (Error.isError(cause) ? cause.message : "unknown"),
        );

        return { ids, shown, error };
      },
      [ink(2), invalid, ink(3)],
    );

    expect(result).toEqual({ ids: [], shown: before, error: "Invalid ink" });
  }

  expect(await page.evaluate(() => device.marks())).toEqual(before);
  const fresh = await tab();
  expect(await fresh.evaluate(() => device.marks())).toEqual(before);
  await fresh.evaluate(() => device.undo());
  expect(await fresh.evaluate(() => device.marks())).toEqual([]);
});

test("new copies keep their ids and undo together when the drawing opens again", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const page = await tab();
  const inks = [ink(3), ink(1), ink(3)];

  const ids = await page.evaluate(async (inks) => {
    const { ids, saved } = device.addAll(inks);
    await saved;

    return ids;
  }, inks);

  expect(new Set(ids).size).toBe(3);
  const fresh = await tab();
  const copies = inks.map((ink, at) => ({ id: ids[at], ink, writer: "You" }));
  expect(await fresh.evaluate(() => device.marks())).toEqual(copies);
  await fresh.evaluate(() => device.undo());
  expect(await fresh.evaluate(() => device.marks())).toEqual([]);
  await fresh.evaluate(() => device.addAll([]).saved);
  await fresh.evaluate(() => device.redo());
  expect(await fresh.evaluate(() => device.marks())).toEqual(copies);
});

test.for(["save", "retry"])(
  "a rejected group leaves its untouched stroke free on %s",
  async (when) => {
    await using cleanup = new AsyncDisposableStack();
    const tab = await visit(cleanup);
    const left = await tab();
    await left.evaluate((value) => device.save(null, value), ink(1));
    await left.evaluate((value) => device.save(null, value), ink(2));
    const right = await tab();
    const [one, two] = await right.evaluate(() => device.marks());

    if (!one || !two) {
      throw new Error("Missing strokes");
    }

    const other = () =>
      left.evaluate(
        ({ id, ink }) => {
          BroadcastChannel.prototype.postMessage = () => {};

          return device.save(id, ink);
        },
        { id: one.id, ink: ink(3) },
      );

    if (when === "save") {
      await other();
    }

    const outcomes = await right.evaluate(
      async ({ when, one, two, group, later }) => {
        if (when === "retry") {
          const put = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function (data, key) {
            IDBObjectStore.prototype.put = put;
            const request = put.call(this, data, key);
            this.transaction.abort();

            return request;
          };
        }

        const work = [
          device.saveAll([
            { id: one, ink: group },
            { id: two, ink: group },
          ]),
          device.save(two, later),
          device.save(one, ""),
        ];

        return (await Promise.allSettled(work)).map(({ status }) => status);
      },
      { when, one: one.id, two: two.id, group: ink(3), later: ink(8) },
    );

    if (when === "retry") {
      expect(outcomes).toEqual(["rejected", "rejected", "rejected"]);
      await other();
    } else {
      expect(outcomes).toEqual(["rejected", "fulfilled", "rejected"]);
    }

    const changed = { ...one, ink: ink(3) };
    const after = [changed, { ...two, ink: ink(8) }];

    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(right.evaluate(() => device.retry())).rejects.toThrow("Stroke changed");
      expect(await right.evaluate(() => device.marks())).toEqual(after);
    }

    await right.evaluate(() => device.discard());
    await right.close();
    const fresh = await tab();
    expect(await fresh.evaluate(() => device.marks())).toEqual(after);
    await fresh.evaluate(() => device.undo());
    expect(await fresh.evaluate(() => device.marks())).toEqual([changed, two]);
    await fresh.evaluate(() => device.undo());
    expect(await fresh.evaluate(() => device.marks())).toEqual([one, two]);
  },
);

test("an erase and a new group can follow two rejected moves and a stale undo", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const left = await tab();

  for (const x of [1, 2, 3]) {
    await left.evaluate((value) => device.save(null, value), ink(x));
  }

  const right = await tab();
  const [one, two, three] = await right.evaluate(() => device.marks());

  if (!one || !two || !three) {
    throw new Error("Missing strokes");
  }

  await left.evaluate(
    async ({ one, other }) => {
      BroadcastChannel.prototype.postMessage = () => {};

      await device.save(one.id, other);
      await device.save(one.id, one.ink);
    },
    { one, other: ink(7) },
  );

  const outcomes = await right.evaluate(
    async ({ a, b, c, first, second, last }) => {
      const move = (ids: Array<string>, ink: string) =>
        device.saveAll(ids.map((id) => ({ id, ink })));

      const work = [
        move([a, b], first),
        move([a, b], second),
        device.undo(),
        device.redo(),
        move([b, c], last),
        device.save(b, ""),
      ];

      return (await Promise.allSettled(work)).map(({ status }) => status);
    },
    { a: one.id, b: two.id, c: three.id, first: ink(4), second: ink(5), last: ink(6) },
  );

  expect(outcomes).toEqual([
    "rejected",
    "rejected",
    "rejected",
    "rejected",
    "fulfilled",
    "fulfilled",
  ]);
  await expect(right.evaluate(() => device.retry())).rejects.toThrow("Stroke changed");
  await right.evaluate(() => device.discard());
  const fresh = await tab();
  const marks = () => fresh.evaluate(() => device.marks());
  expect(await marks()).toEqual([one, { ...three, ink: ink(6) }]);
  await fresh.evaluate(() => device.undo());
  expect(await marks()).toEqual([one, { ...two, ink: ink(6) }, { ...three, ink: ink(6) }]);
  await fresh.evaluate(() => device.undo());
  expect(await marks()).toEqual([one, two, three]);
  await fresh.evaluate(() => device.undo());
  expect(await marks()).toEqual([{ ...one, ink: ink(7) }, two, three]);
});
