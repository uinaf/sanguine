import { expect, test } from "vite-plus/test";

import type { openDevice } from "../src/room/device.ts";
import { visit } from "./private-tabs.ts";

declare const startDevice: typeof openDevice;
declare const device: Awaited<ReturnType<typeof openDevice>>;

const ink = (x: number) => JSON.stringify({ d: "M1 2L3 4", x, y: 0, width: 2, color: "red" });
const first = ink(1);
const second = ink(2);
const moved = ink(3);

test("pending strokes, edits and erasures retain identity and order across reopen and redo", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const page = await tab();

  const initial = await page.evaluate(
    async ([a, b]) => {
      const previews: Array<ReturnType<typeof device.marks>> = [];
      const off = device.subscribe(() => previews.push(device.marks()));
      const work = [device.save(null, a), device.save(null, b)];
      off();
      const snapshot = device.marks();
      await Promise.all(work);

      return { snapshot, previews };
    },
    [first, second] as const,
  );

  const [a, b] = initial.snapshot;

  if (!a || !b) {
    throw new Error("Missing pending strokes");
  }

  expect(a.id).not.toBe(b.id);
  expect(initial.previews).toEqual([[a], [a, b]]);
  expect(a).toEqual({ id: a.id, ink: first, writer: "You" });
  expect(b).toEqual({ id: b.id, ink: second, writer: "You" });
  expect(
    await page.evaluate(
      async ({ id, value }) => {
        await device.save(id, value);
        await device.save(id, "");
        const erased = device.marks();
        const work = device.undo();
        const restored = device.marks();
        await work;
        await device.undo();

        return { erased, restored };
      },
      { id: a.id, value: moved },
    ),
  ).toEqual({ erased: [b], restored: [{ ...a, ink: moved }, b] });
  await page.close();
  const reopened = await tab();
  expect(await reopened.evaluate(() => device.marks())).toEqual([a, b]);
  expect(
    await reopened.evaluate(async () => {
      await device.redo();
      await device.redo();

      return device.marks();
    }),
  ).toEqual([b]);
  expect(
    await reopened.evaluate(async () => {
      await device.undo();
      await device.save(null, device.marks()[0]?.ink ?? "");

      return device.canRedo();
    }),
  ).toBe(false);
});

test("two tabs keep simultaneous additions and reject stale undo and edits even without broadcasts", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const left = await tab();
  const right = await tab();
  await Promise.all([
    left.evaluate((value) => device.save(null, value), first),
    right.evaluate((value) => device.save(null, value), second),
  ]);
  await left.waitForFunction(() => device.marks().length === 2);
  await right.waitForFunction(() => device.marks().length === 2);
  const both = await right.evaluate(() => device.marks());
  expect(both.map((mark) => mark.ink).sort()).toEqual([first, second]);
  expect(await left.evaluate(() => device.marks())).toEqual(both);
  await right.evaluate(async () => {
    device.close();
    Object.assign(window, { device: await startDevice() });
  });
  const id = both[0]?.id;

  if (!id) {
    throw new Error("Missing stroke");
  }

  await left.evaluate(
    ({ id, value }) => {
      BroadcastChannel.prototype.postMessage = () => {};

      return device.save(id, value);
    },
    { id, value: moved },
  );
  await expect(right.evaluate(() => device.undo())).rejects.toThrow("history changed");
  await expect(right.evaluate(() => device.retry())).rejects.toThrow("history changed");
  await right.evaluate(() => device.discard());
  await left.evaluate(() => device.undo());
  await expect(right.evaluate((target) => device.save(target, ""), id)).rejects.toThrow(
    "Stroke changed",
  );
  await left.evaluate(() => device.redo());
  await right.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
  );
  await right.waitForFunction((value) => device.marks()[0]?.ink === value, moved);
  expect(await right.evaluate(() => device.marks())).toEqual(
    await left.evaluate(() => device.marks()),
  );
  await right.evaluate(() => {
    const work = device.undo();
    device.close();

    return work;
  });
  await left.waitForFunction((value) => device.marks()[0]?.ink === value, both[0]?.ink);
});

test("retry reopens a closed connection and keeps the original stroke once", async () => {
  await using cleanup = new AsyncDisposableStack();
  const page = await (await visit(cleanup))();
  await page.evaluate((value) => device.save(null, value), first);

  const result = await page.evaluate(async (value) => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      IDBDatabase.prototype.transaction = transaction;
      this.close();

      return transaction.apply(this, args);
    };

    const write = device.save(null, value);
    const before = device.marks();

    const failed = await write.then(
      () => false,
      () => true,
    );

    await device.retry();
    await device.retry();

    return { before, failed, after: device.marks() };
  }, second);

  expect(result.failed).toBe(true);
  expect(result.before).toHaveLength(2);
  expect(result.after).toEqual(result.before);
});

test("abort rolls back the preview; invalid stored ink survives failed reads and writes", async () => {
  await using cleanup = new AsyncDisposableStack();
  const page = await (await visit(cleanup))();
  await page.evaluate((value) => device.save(null, value), first);
  const before = await page.evaluate(() => device.marks());
  await expect(
    page.evaluate((value) => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (data, key) {
        const result = put.call(this, data, key);
        this.transaction.abort();
        IDBObjectStore.prototype.put = put;

        return result;
      };

      return device.save(null, value);
    }, second),
  ).rejects.toThrow("aborted");
  expect(await page.evaluate(() => device.marks())).toEqual(before);
  await page.evaluate(() => device.discard());
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("sanguine-personal");
        request.onsuccess = () => {
          const tx = request.result.transaction("drawing", "readwrite");
          tx.objectStore("drawing").put(
            {
              edits: [{ key: crypto.randomUUID(), target: null, ink: "broken" }],
              cursor: 0,
            },
            "home",
          );
          tx.oncomplete = () => {
            request.result.close();
            resolve();
          };

          tx.onabort = () => reject(tx.error);
        };
      }),
  );
  await expect(page.evaluate((value) => device.save(null, value), second)).rejects.toThrow();
  expect(await page.evaluate(() => device.marks())).toEqual(before);
  await expect(page.evaluate(() => startDevice())).rejects.toThrow();
});

test("a group is one transaction and one undo step, also after a reload", async () => {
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

  const move = async (value: string) => {
    const changes = (await page.evaluate(() => device.marks())).map(({ id }) => ({
      id,
      ink: value,
    }));

    await page.evaluate((given) => device.saveAll(given), changes);
  };

  await move(moved);
  await move(first);
  await page.close();

  const reopened = await tab();
  const inks = () => reopened.evaluate(() => device.marks().map((mark) => mark.ink));

  expect(await inks()).toEqual([first, first]);
  await reopened.evaluate(() => device.undo());
  expect(await inks()).toEqual([moved, moved]);
  await reopened.evaluate(() => device.undo());
  expect(await reopened.evaluate(() => device.marks())).toEqual(before);
  await reopened.evaluate(() => device.redo());
  expect(await inks()).toEqual([moved, moved]);
  await reopened.evaluate(() => device.undo());
  await reopened.evaluate(() => device.undo());
  expect(await inks()).toEqual([first]);
});

test("a group that another tab has changed in part saves nothing", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const left = await tab();

  await left.evaluate(
    async ([a, b]) => {
      await device.save(null, a);
      await device.save(null, b);
    },
    [first, second] as const,
  );

  const right = await tab();
  const [one, two] = await left.evaluate(() => device.marks());

  if (!one || !two) {
    throw new Error("Missing strokes");
  }

  await left.evaluate(
    ({ id, value }) => {
      BroadcastChannel.prototype.postMessage = () => {};

      return device.save(id, value);
    },
    { id: two.id, value: moved },
  );
  await expect(
    right.evaluate(
      (changes) => device.saveAll(changes),
      [one, two].map(({ id }) => ({ id, ink: "" })),
    ),
  ).rejects.toThrow("Stroke changed");
  expect(await right.evaluate(() => device.marks())).toEqual([one, { ...two, ink: moved }]);
});

test("a group of new strokes is one transaction and one undo step, also after a retry and a reload", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const page = await tab();

  await page.evaluate((value) => device.save(null, value), first);

  const { ids, failed, rolledBack } = await page.evaluate(
    async (inks) => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (data, key) {
        IDBObjectStore.prototype.put = put;
        const result = put.call(this, data, key);
        this.transaction.abort();

        return result;
      };

      const added = device.addAll(inks);

      const failure = await added.saved.then(
        () => false,
        () => true,
      );

      const left = device.marks().length;
      await device.retry();

      return { ids: added.ids, failed: failure, rolledBack: left };
    },
    [second, moved],
  );

  expect({ failed, rolledBack }).toEqual({ failed: true, rolledBack: 1 });
  await page.close();

  const reopened = await tab();

  const marks = () =>
    reopened.evaluate(() => device.marks().map(({ id, ink: value }) => [id, value]));

  const [original, ...copies] = await marks();

  expect(copies).toEqual([
    [ids[0], second],
    [ids[1], moved],
  ]);
  await reopened.evaluate(
    (changes) => device.saveAll(changes),
    ids.map((id) => ({ id, ink: first })),
  );
  await reopened.evaluate(() => device.undo());
  expect(await marks()).toEqual([original, ...copies]);
  await reopened.evaluate(() => device.undo());
  expect(await marks()).toEqual([original]);
  await reopened.evaluate(() => device.redo());
  expect(await marks()).toEqual([original, ...copies]);
});

test("a copy and its undo wait for a failed move and keep the same ids through retry", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const page = await tab();

  const result = await page.evaluate(
    async ([a, b, c]) => {
      await device.save(null, a);
      const [original] = device.marks();

      if (!original) {
        throw new Error("Missing stroke");
      }

      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (data, key) {
        IDBObjectStore.prototype.put = put;
        const request = put.call(this, data, key);
        this.transaction.abort();

        return request;
      };

      const move = device.save(original.id, b);
      const copy = device.addAll([b, c]);
      const work = [move, copy.saved, device.undo()];
      const outcomes = (await Promise.allSettled(work)).map(({ status }) => status);
      const failed = device.marks();
      await device.retry();

      return { outcomes, original, ids: copy.ids, failed, retried: device.marks() };
    },
    [first, moved, second] as const,
  );

  const { original, ids } = result;
  expect(result.failed).toEqual([original]);
  expect(result.outcomes).toEqual(["rejected", "rejected", "rejected"]);
  expect(result.retried).toEqual([{ ...original, ink: moved }]);
  await page.close();

  const reopened = await tab();
  await reopened.evaluate(() => device.redo());
  expect(await reopened.evaluate(() => device.marks())).toEqual([
    { ...original, ink: moved },
    { id: ids[0], ink: moved, writer: "You" },
    { id: ids[1], ink: second, writer: "You" },
  ]);
});

test.for(["undo", "erase"])("a conflicting %s lets a later stroke save", async (action) => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const left = await tab();
  await left.evaluate((value) => device.save(null, value), first);
  const right = await tab();
  const [one] = await right.evaluate(() => device.marks());

  if (!one) {
    throw new Error("Missing stroke");
  }

  await left.evaluate(
    ({ id, ink }) => {
      BroadcastChannel.prototype.postMessage = () => {};

      return device.save(id, ink);
    },
    { id: one.id, ink: moved },
  );

  const result = await right.evaluate(
    async ({ id, ink, action }) => {
      const stale = action === "undo" ? device.undo() : device.save(id, "");
      const fresh = device.save(null, ink);
      const [before, after] = await Promise.allSettled([stale, fresh]);
      device.discard();

      return { before: before.status, after: after.status, marks: device.marks() };
    },
    { id: one.id, ink: second, action },
  );

  expect(result.before).toBe("rejected");
  expect(result.after).toBe("fulfilled");
  expect(result.marks.map((mark) => mark.ink)).toEqual([moved, second]);
  await right.close();

  const reopened = await tab();
  expect(await reopened.evaluate(() => device.marks())).toEqual(result.marks);
  await reopened.evaluate(() => device.undo());
  expect(await reopened.evaluate(() => device.marks())).toEqual([{ ...one, ink: moved }]);
});

test("retry keeps both undos behind a failed save, and redo keeps the two original strokes", async () => {
  await using cleanup = new AsyncDisposableStack();
  const page = await (await visit(cleanup))();
  await page.evaluate((value) => device.save(null, value), first);

  const result = await page.evaluate(async (value) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, key) {
      IDBObjectStore.prototype.put = put;
      const request = put.call(this, data, key);
      this.transaction.abort();

      return request;
    };

    const inks = () => device.marks().map((mark) => mark.ink);
    const work = [device.save(null, value), device.undo(), device.undo()];
    const outcomes = (await Promise.allSettled(work)).map(({ status }) => status);
    const failed = inks();
    await device.retry();

    const retried = inks();
    await device.redo();
    const original = inks();
    await device.redo();

    return { outcomes, failed, retried, original, restored: inks() };
  }, second);

  expect(result).toEqual({
    outcomes: ["rejected", "rejected", "rejected"],
    failed: [first],
    retried: [],
    original: [first],
    restored: [first, second],
  });
});

test("a stale undo on retry leaves the other tab's change and saves the new stroke once", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const left = await tab();
  await left.evaluate((value) => device.save(null, value), first);
  const right = await tab();

  const outcomes = await right.evaluate(async (value) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, key) {
      IDBObjectStore.prototype.put = put;
      const request = put.call(this, data, key);
      this.transaction.abort();

      return request;
    };

    const work = [device.undo(), device.save(null, value)];

    return (await Promise.allSettled(work)).map(({ status }) => status);
  }, second);

  expect(outcomes).toEqual(["rejected", "rejected"]);
  await left.evaluate((value) => device.save(null, value), moved);

  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(right.evaluate(() => device.retry())).rejects.toThrow("history changed");
    expect(await right.evaluate(() => device.marks().map((mark) => mark.ink))).toEqual([
      first,
      moved,
      second,
    ]);
    expect(await right.evaluate(() => device.staleStep())).toBe(true);
  }

  await right.evaluate(() => device.discard());
  await right.close();
  const reopened = await tab();
  expect(await reopened.evaluate(() => device.marks().map((mark) => mark.ink))).toEqual([
    first,
    moved,
    second,
  ]);
});

test("a change made after undo cannot overtake an aborted move, even if retry fails again", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const page = await tab();

  const result = await page.evaluate(
    async ([a, b, c]) => {
      await device.save(null, a);
      const [original] = device.marks();

      if (!original) {
        throw new Error("Missing stroke");
      }

      const put = IDBObjectStore.prototype.put;
      let aborts = 2;
      IDBObjectStore.prototype.put = function (data, key) {
        const request = put.call(this, data, key);
        this.transaction.abort();

        if (!--aborts) {
          IDBObjectStore.prototype.put = put;
        }

        return request;
      };

      const inks = () => device.marks().map((mark) => mark.ink);
      const work = [device.save(original.id, b), device.undo(), device.save(original.id, c)];
      const preview = inks();
      const outcomes = (await Promise.allSettled(work)).map(({ status }) => status);
      const failed = inks();
      const again = await device.retry().then(() => "saved", String);
      const after = inks();

      return { preview, outcomes, failed, again, after };
    },
    [first, moved, second] as const,
  );

  expect(result).toEqual({
    preview: [second],
    outcomes: ["rejected", "rejected", "rejected"],
    failed: [first],
    again: "Error: Drawing transaction aborted",
    after: [first],
  });
  await page.evaluate(() => device.retry());
  await page.evaluate(() => device.retry());
  await page.close();

  const reopened = await tab();
  const inks = () => reopened.evaluate(() => device.marks().map((mark) => mark.ink));

  expect(await inks()).toEqual([second]);
  await reopened.evaluate(() => device.undo());
  expect(await inks()).toEqual([first]);
  await reopened.evaluate(() => device.undo());
  expect(await inks()).toEqual([]);
});

test("a save after a failure waits for a retry that works, and a discard drops it", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const page = await tab();

  const result = await page.evaluate(
    async ([a, b, c]) => {
      const put = IDBObjectStore.prototype.put;

      const abortNext = () => {
        IDBObjectStore.prototype.put = function (data, key) {
          IDBObjectStore.prototype.put = put;
          const request = put.call(this, data, key);
          this.transaction.abort();

          return request;
        };
      };

      const inks = () => device.marks().map((mark) => mark.ink);

      abortNext();
      const failed = await Promise.allSettled([device.save(null, a)]);
      const held = await Promise.allSettled([device.save(null, b)]);
      abortNext();
      const again = await Promise.allSettled([device.retry(), device.save(null, c)]);
      const before = inks();
      const saved = await Promise.allSettled([device.retry()]);
      const after = inks();
      abortNext();
      await Promise.allSettled([device.save(null, a)]);
      await Promise.allSettled([device.save(null, b)]);
      device.discard();
      await device.retry();

      const outcomes = [failed, held, again, saved].map((all) => all.map(({ status }) => status));

      return { outcomes, before, after, discarded: inks() };
    },
    [first, second, moved] as const,
  );

  expect(result).toEqual({
    outcomes: [["rejected"], ["rejected"], ["rejected", "rejected"], ["fulfilled"]],
    before: [],
    after: [first, second, moved],
    discarded: [first, second, moved],
  });
  await page.close();
  expect(await (await tab()).evaluate(() => device.marks().map((mark) => mark.ink))).toEqual([
    first,
    second,
    moved,
  ]);
});

test("a stroke that arrives while a retry commits is saved once, behind the failed one", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const page = await tab();

  const status = await page.evaluate(
    async ([a, b]) => {
      const put = IDBObjectStore.prototype.put;
      let late: Promise<void> | undefined;

      const commitLate: typeof put = function (this: IDBObjectStore, data, key) {
        IDBObjectStore.prototype.put = put;
        late = device.save(null, b);

        return put.call(this, data, key);
      };

      IDBObjectStore.prototype.put = function (data, key) {
        IDBObjectStore.prototype.put = commitLate;
        const request = put.call(this, data, key);
        this.transaction.abort();

        return request;
      };

      await device.save(null, a).catch(() => {});
      await device.retry();
      const [result] = await Promise.allSettled([late]);

      return result.status;
    },
    [first, second] as const,
  );

  expect(status).toBe("fulfilled");
  await page.close();
  expect(await (await tab()).evaluate(() => device.marks().map((mark) => mark.ink))).toEqual([
    first,
    second,
  ]);
});

test("a stroke is saved at once when a retry leaves only a conflict", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const left = await tab();
  await left.evaluate((value) => device.save(null, value), first);
  const right = await tab();
  await right.evaluate(async () => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (data, key) {
      IDBObjectStore.prototype.put = put;
      const request = put.call(this, data, key);
      this.transaction.abort();

      return request;
    };

    await device.save(device.marks()[0]?.id ?? null, "").catch(() => {});
  });
  await left.evaluate((value) => device.save(device.marks()[0]?.id ?? null, value), moved);
  await expect(right.evaluate(() => device.retry())).rejects.toThrow("Stroke changed");
  await right.evaluate((value) => device.save(null, value), second);
  await right.evaluate(() => device.discard());
  await right.close();
  expect(await (await tab()).evaluate(() => device.marks().map((mark) => mark.ink))).toEqual([
    moved,
    second,
  ]);
});

test("an undo behind a save never takes back what another tab saved in between", async () => {
  await using cleanup = new AsyncDisposableStack();
  const tab = await visit(cleanup);
  const left = await tab();
  const right = await tab();

  const held = await left.evaluateHandle(async (value) => {
    const request = indexedDB.open("sanguine-personal");
    await new Promise<void>((resolve, reject) => {
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    const store = request.result.transaction("drawing", "readwrite").objectStore("drawing");
    let isHeld = true;

    const spin = () => {
      if (isHeld) {
        store.get("home").onsuccess = spin;
      }
    };

    spin();
    const work = Promise.allSettled([device.save(null, value), device.undo()]);

    return {
      async release() {
        isHeld = false;

        return (await work).map((one) =>
          one.status === "rejected" ? String(one.reason) : "saved",
        );
      },
    };
  }, first);

  const other = await right.evaluateHandle((value) => ({ work: device.save(null, value) }), second);

  expect(await held.evaluate(({ release }) => release())).toEqual([
    "saved",
    "Error: Drawing history changed in another tab",
  ]);
  await other.evaluate(({ work }) => work);
  expect(await right.evaluate(() => device.marks().map((mark) => mark.ink))).toEqual([
    first,
    second,
  ]);
});

test("a failure asks once for what is under way, before the rollback and never after close", async () => {
  await using cleanup = new AsyncDisposableStack();
  const page = await (await visit(cleanup))();

  const calls = await page.evaluate(async (value) => {
    const seen: Array<number> = [];
    device.onFailure(() => seen.push(device.marks().length));

    for (const isClosed of [false, true]) {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (data, key) {
        IDBObjectStore.prototype.put = put;
        const request = put.call(this, data, key);
        this.transaction.abort();

        return request;
      };

      const work = device.save(null, value);

      if (isClosed) {
        device.close();
      }

      await work.catch(() => {});
      device.discard();
    }

    return seen;
  }, first);

  expect(calls).toEqual([1]);
});
