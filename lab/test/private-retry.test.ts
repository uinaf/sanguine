import { expect, test } from "vite-plus/test";

import type { openDevice } from "../../apps/www/src/room/device.ts";
import { visit } from "../../apps/www/test/private-tabs.ts";

declare const device: Awaited<ReturnType<typeof openDevice>>;

const ink = (x: number) => JSON.stringify({ d: "M1 2L3 4", x, y: 0, width: 2, color: "red" });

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
