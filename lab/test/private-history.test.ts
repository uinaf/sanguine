import { expect, test } from "vite-plus/test";

import type { openDevice } from "../../apps/www/src/room/device.ts";
import { visit } from "../../apps/www/test/private-tabs.ts";

declare const startDevice: typeof openDevice;
declare const device: Awaited<ReturnType<typeof openDevice>>;

const ink = (x: number) => JSON.stringify({ d: "M1 2L3 4", x, y: 0, width: 2, color: "red" });
const first = ink(1);
const second = ink(2);
const moved = ink(3);

function countChecks() {
  const checks = { count: 0 };
  const supports = CSS.supports.bind(CSS);

  CSS.supports = (property: string, value?: string) => {
    checks.count++;

    return value === undefined ? supports(property) : supports(property, value);
  };

  return checks;
}

test("a save, a move, an undo and a retry check only new paths, also in the other tab", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const page = await tab();

  await page.evaluate(
    async ([a, b, c]) => {
      await device.save(null, a);
      await device.save(null, b);
      await device.save(null, c);
    },
    [first, second, moved] as const,
  );
  const other = await tab();
  const checks = await page.evaluateHandle(countChecks);
  const otherChecks = await other.evaluateHandle(countChecks);

  const counts = await page.evaluate(
    async ({ seen, added, left, right, late }) => {
      const during = async (work: () => Promise<void>) => {
        const before = seen.count;
        await work();

        return seen.count - before;
      };

      const [one, two] = device.marks();

      if (!one || !two) {
        throw new Error("Missing strokes");
      }

      return {
        save: await during(() => device.save(null, added)),
        move: await during(() =>
          device.saveAll([
            { id: one.id, ink: left },
            { id: two.id, ink: right },
          ]),
        ),
        erase: await during(() => device.save(one.id, "")),
        undo: await during(() => device.undo()),
        redo: await during(() => device.redo()),
        retry: await during(async () => {
          const put = IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put = function (data, key) {
            IDBObjectStore.prototype.put = put;
            const request = put.call(this, data, key);
            this.transaction.abort();

            return request;
          };

          await device.save(null, late).catch(() => {});
          await device.retry();
        }),
      };
    },
    { seen: checks, added: ink(4), left: ink(5), right: ink(6), late: ink(7) },
  );

  expect(counts).toEqual({ save: 1, move: 2, erase: 0, undo: 0, redo: 0, retry: 1 });

  const marks = await page.evaluate(() => device.marks());
  expect(marks.map((mark) => mark.ink)).toEqual([ink(6), moved, ink(4), ink(7)]);
  await other.waitForFunction(
    (expected) => JSON.stringify(device.marks()) === expected,
    JSON.stringify(marks),
  );
  expect(await otherChecks.evaluate(({ count }) => count)).toBe(4);
});

type Stored = {
  edits: Array<{ key: string; target: string | null; ink: string }>;
  cursor: number;
};

function stored(given: Stored | null) {
  return new Promise<unknown>((resolve, reject) => {
    const request = indexedDB.open("sanguine-personal");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const tx = request.result.transaction("drawing", given ? "readwrite" : "readonly");
      const store = tx.objectStore("drawing");

      if (given) {
        store.put(given, "home");
      }

      const read = store.get("home");
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        request.result.close();
        resolve(read.result);
      };
    };
  });
}

const key = (at: number) => `0000000${at}-0000-4000-8000-000000000000`;

test("a changed path under a known key must still pass the browser’s check", async () => {
  await using cleanup = new AsyncDisposableStack();
  const page = await (await visit(cleanup))();

  await page.evaluate((value) => device.save(null, value), first);
  const before = await page.evaluate(() => device.marks());
  const [mark] = before;

  if (!mark) {
    throw new Error("Missing stroke");
  }

  const incomplete = JSON.stringify({ d: "M1 2L3", x: 1, y: 0, width: 2, color: "red" });
  const damaged = { edits: [{ key: mark.id, target: null, ink: incomplete }], cursor: 1 };

  await page.evaluate(stored, damaged);
  await expect(page.evaluate((value) => device.save(null, value), second)).rejects.toThrow(
    "Invalid input",
  );
  expect(await page.evaluate(stored, null)).toEqual(damaged);
  expect(await page.evaluate(() => device.marks())).toEqual(before);
});

test("a save keeps an older history as it is, and a broken path in it stops every save until it is gone", async () => {
  await using cleanup = new AsyncDisposableStack();
  const page = await (await visit(cleanup))();

  const older: Stored["edits"] = [
    { key: key(0), target: null, ink: first },
    { key: key(1), target: null, ink: second },
    { key: key(2), target: key(0), ink: moved },
    { key: key(3), target: key(1), ink: "" },
  ];

  const save = (value: string) => page.evaluate((given) => device.save(null, given), value);
  const retry = () => page.evaluate(() => device.retry());
  const marks = () => page.evaluate(() => device.marks());

  await page.evaluate(stored, {
    edits: [...older, { key: key(4), target: key(0), ink: "" }],
    cursor: 4,
  });
  await page.evaluate(async () => {
    device.close();
    Object.assign(window, { device: await startDevice() });
  });
  await save(second);

  const before = await marks();
  const [, mark] = before;

  if (!mark) {
    throw new Error("Missing stroke");
  }

  const edits = [...older, { key: mark.id, target: null, ink: second }];
  expect(before.map((one) => one.ink)).toEqual([moved, second]);
  expect(await page.evaluate(stored, null)).toEqual({ edits, cursor: 5 });

  const damaged: Array<Stored["edits"]> = [
    [...edits, { key: key(4), target: key(0), ink: "broken" }],
    edits.map((edit) => (edit.key === key(2) ? { ...edit, ink: "broken" } : edit)),
  ];

  for (const broken of damaged) {
    await page.evaluate(stored, { edits: broken, cursor: 5 });
    await expect(save(first)).rejects.toThrow("Invalid input");
    await expect(retry(), "a retry reads the drawing again").rejects.toThrow("Invalid input");
    expect(await page.evaluate(stored, null)).toEqual({ edits: broken, cursor: 5 });
    expect(await marks()).toEqual(before);
  }

  await page.evaluate(stored, { edits, cursor: 5 });
  await retry();

  const retried = await marks();
  expect(retried.slice(0, 2)).toEqual(before);
  expect(retried.slice(2).map((one) => one.ink)).toEqual([first, first]);
  await page.evaluate(async () => {
    await device.undo();
    await device.undo();
    await device.undo();
    await device.undo();
  });
  expect((await marks()).map((one) => one.ink)).toEqual([moved, second]);
  expect(await page.evaluate(stored, null)).toEqual({
    edits: [
      ...edits,
      ...retried.slice(2).map((one) => ({ key: one.id, target: null, ink: one.ink })),
    ],
    cursor: 3,
  });
});

test("each private save, undo and retry asks for strict durability", async () => {
  await using cleanup = new AsyncDisposableStack();
  const page = await (await visit(cleanup))();

  const writes = await page.evaluate(
    async ([a, b]) => {
      const seen: Array<string> = [];
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...args) {
        const tx = transaction.apply(this, args);

        if (tx.mode === "readwrite") {
          seen.push(tx.durability);
        }

        return tx;
      };

      await device.save(null, a);
      await device.undo();

      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (data, key) {
        IDBObjectStore.prototype.put = put;
        const request = put.call(this, data, key);
        this.transaction.abort();

        return request;
      };

      await device.save(null, b).catch(() => {});
      await device.retry();

      return seen;
    },
    [first, second] as const,
  );

  expect(writes).toEqual(["strict", "strict", "strict", "strict"]);
});

test("a group that names a stroke twice saves nothing and keeps undo and redo", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const page = await tab();

  await page.evaluate(
    async ([a, b]) => {
      await device.save(null, a);
      await device.save(null, b);
    },
    [first, second] as const,
  );
  const before = await page.evaluate(() => device.marks());
  const [one, two] = before;

  if (!one || !two) {
    throw new Error("Missing strokes");
  }

  await page.evaluate(
    async ({ id, value }) => {
      await device.save(id, value);
      await device.undo();
    },
    { id: one.id, value: moved },
  );

  const history = {
    edits: [
      { key: one.id, target: null, ink: first },
      { key: two.id, target: null, ink: second },
      { key: expect.any(String), target: one.id, ink: moved },
    ],
    cursor: 2,
  };

  expect(await page.evaluate(stored, null)).toEqual(history);

  const erase = { id: one.id, ink: "" };
  const move = { id: one.id, ink: moved };

  const groups = [
    [erase, erase],
    [erase, move],
    [move, erase],
    [erase, { id: two.id, ink: moved }, erase],
  ];

  for (const group of groups) {
    const outcome = await page.evaluate(
      (changes) => device.saveAll(changes).then(() => "saved", String),
      group,
    );

    expect({ outcome, stored: await page.evaluate(stored, null) }).toEqual({
      outcome: "Error: A stroke is in this change twice",
      stored: history,
    });
    expect(await page.evaluate(() => device.marks())).toEqual(before);
  }

  await page.close();
  const reopened = await tab();
  expect(await reopened.evaluate(() => device.marks())).toEqual(before);
  await reopened.evaluate(() => device.redo());
  expect(await reopened.evaluate(() => device.marks())).toEqual([{ ...one, ink: moved }, two]);
  await reopened.evaluate((id) => device.save(id, ""), one.id);
  expect(await reopened.evaluate(() => device.marks())).toEqual([two]);
  await reopened.evaluate(() => device.undo());
  expect(await reopened.evaluate(() => device.marks())).toEqual([{ ...one, ink: moved }, two]);
});
