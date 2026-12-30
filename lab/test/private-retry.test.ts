import { expect, test } from "vite-plus/test";

import type { openDevice } from "../../apps/www/src/room/device.ts";
import { visit } from "../../apps/www/test/private-tabs.ts";

declare const device: Awaited<ReturnType<typeof openDevice>>;

const ink = (x: number) => JSON.stringify({ d: "M1 2L3 4", x, y: 0, width: 2, color: "red" });

test("a stroke waiting for Retry gets the latest storage error", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const page = await tab();

  const errors = await page.evaluate(
    async ([first, during, after]) => {
      const put = IDBObjectStore.prototype.put;
      let attempts = 0;
      IDBObjectStore.prototype.put = () => {
        if (++attempts === 1) {
          throw new Error("Write failed");
        }

        IDBObjectStore.prototype.put = put;
        throw new Error("No space left");
      };

      const failed = await device.save(null, first).catch(String);
      const retry = device.retry();

      const waiting = await Promise.all(
        [retry, device.retry(), device.save(null, during)].map((work) => work.catch(String)),
      );

      const later = await device.save(null, after).catch(String);
      await device.retry();

      return [failed, ...waiting, later];
    },
    [ink(1), ink(2), ink(3)] as const,
  );

  const latest = "Error: No space left";
  expect(errors).toEqual(["Error: Write failed", latest, latest, latest, latest]);
  await page.close();
  const back = await tab();
  expect(await back.evaluate(() => device.marks().map(({ ink }) => ink))).toEqual([
    ink(1),
    ink(2),
    ink(3),
  ]);
});

test("a conflict keeps the last move of a stroke that the other tab left alone", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const first = await tab();
  await first.evaluate((value) => device.save(null, value), ink(1));
  await first.evaluate((value) => device.save(null, value), ink(2));
  const second = await tab();
  await first.evaluate((value) => {
    BroadcastChannel.prototype.postMessage = () => {};

    return device.save(device.marks()[0]?.id ?? "", value);
  }, ink(3));

  const result = await second.evaluate(
    async ([stale, held]) => {
      const [a, b] = device.marks();

      if (!a || !b) {
        throw new Error("Missing strokes");
      }

      let saving: Promise<void> | undefined;
      device.onFailure(() => {
        saving = device.save(b.id, held);
      });

      const outcome = await device.save(a.id, stale).then(
        () => "saved",
        (cause: unknown) => (Error.isError(cause) ? cause.message : "unexpected failure"),
      );

      await saving;
      device.discard();

      return { outcome, inks: device.marks().map(({ ink }) => ink) };
    },
    [ink(4), ink(5)] as const,
  );

  expect(result.outcome).toBe("Stroke changed in another tab");
  expect(result.inks, "the held move still saves").toEqual([ink(3), ink(5)]);
  await second.close();
  const back = await tab();
  expect(await back.evaluate(() => device.marks().map(({ ink }) => ink))).toEqual([ink(3), ink(5)]);
});

test("a failed private save keeps the move on screen and the stroke finished during retry", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const page = await tab();

  const result = await page.evaluate(
    async ([original, moved, finished, pen]) => {
      await device.save(null, original);
      const [one] = device.marks();

      if (!one) {
        throw new Error("Missing stroke");
      }

      const inks = () => device.marks().map((mark) => mark.ink);
      const preview: Array<Array<string>> = [];
      let held: Promise<string> | undefined;
      device.onFailure(() => {
        preview.push(inks());
        held = device.save(one.id, finished).then(
          () => "saved",
          () => "waiting",
        );
      });

      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (data, key) {
        IDBObjectStore.prototype.put = put;
        const request = put.call(this, data, key);
        this.transaction.abort();

        return request;
      };

      const failed = await device.save(one.id, moved).then(
        () => "saved",
        () => "waiting",
      );

      const next = await held;
      const before = inks();
      let writes = 0;
      IDBObjectStore.prototype.put = function (data, key) {
        writes++;

        return put.call(this, data, key);
      };

      const retry = device.retry();
      const another = device.retry();
      const results = await Promise.allSettled([retry, another, device.save(null, pen)]);

      return {
        preview,
        failed,
        next,
        before,
        writes,
        outcomes: results.map(({ status }) => status),
        saved: inks(),
      };
    },
    [ink(1), ink(2), ink(3), ink(4)] as const,
  );

  expect(result.preview, "before rollback").toEqual([[ink(2)]]);
  expect([result.failed, result.next], "nothing goes ahead of Retry").toEqual([
    "waiting",
    "waiting",
  ]);
  expect(result.before).toEqual([ink(1)]);
  expect(result.writes, "one retry and one new stroke").toBe(2);
  expect(result.outcomes).toEqual(["fulfilled", "fulfilled", "fulfilled"]);
  expect(result.saved).toEqual([ink(3), ink(4)]);
  await page.close();
  const reopened = await tab();
  const inks = () => reopened.evaluate(() => device.marks().map((mark) => mark.ink));
  expect(await inks()).toEqual([ink(3), ink(4)]);

  for (const x of [3, 2, 1]) {
    await reopened.evaluate(() => device.undo());
    expect(await inks()).toEqual([ink(x)]);
  }
});
