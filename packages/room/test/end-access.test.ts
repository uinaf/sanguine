import { setImmediate } from "node:timers/promises";

import { expect, onTestFinished, test } from "vite-plus/test";

import { create, edit } from "../../core/test/words.ts";
import { accessLookup, claims, clockMarginMs, openingAnswerMs } from "../src/budget.ts";
import { openRooms } from "../src/rooms.ts";
import {
  becomes,
  hears,
  joined,
  openWorld,
  passesMs,
  passesUntil,
  restore,
  settle,
} from "./harness.ts";
import { fills, isChecked, openWith } from "./with-snapshots.ts";

const removal = (id: number) => ({
  personId: "ben",
  by: "owner",
  endsRuns: true,
  requestId: new Uint8Array(16).fill(id),
});

const stored = (position: number) => ({ tag: "stored", history: "history", position });

test("S2: an ordinary call on a different server cannot take a healthy owner's claim", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const other = openRooms(here.host("other"));
  onTestFinished(() => other.stop());
  let answered = false;

  const result = other.endAccess("canvas", removal(1)).finally(() => {
    answered = true;
  });

  await passesUntil(here, () => answered);
  expect(await result).toEqual({ tag: "not_yet" });
  expect(here.batches).toHaveLength(0);
  ann.edit(edit("A1/x", "ann", [create("still here")]));
  await hears(ann, "A1 saved");
  expect(await here.rooms.endAccess("canvas", removal(1))).toEqual(stored(2));
});

test.each([false, true])(
  "S3: visitors enter during the wait, retained retry: %s",
  async (retry) => {
    const here = openWorld();
    await here.rooms.reached("canvas");

    if (retry) {
      expect(await here.rooms.endAccess("canvas", removal(1))).toEqual(stored(1));
    }

    const second = openRooms(here.host("fallback"));
    onTestFinished(() => second.stop());
    let returned = false;

    const result = second.endAccess("canvas", removal(1), "owner_unreachable").finally(() => {
      returned = true;
    });

    const ann = await joined({ ...here, rooms: second }, "A");
    ann.edit(edit("A1/x", "ann", [create("welcome")]));
    await hears(ann, "A1 saved");
    expect(returned).toBe(false);
    await passesMs(here, claims.lastsMs + clockMarginMs);
    expect(await result).toEqual(stored(1));
    expect(here.batches).toHaveLength(2);
  },
);

test("S2: only the conflicting request fails, both during and after a save", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const reply = Promise.withResolvers<void>();
  here.answer(async (batch, really) => {
    await reply.promise;

    return really(batch);
  });
  const first = here.rooms.endAccess("canvas", removal(1));
  await becomes(() => here.batches.length, 1);
  const retry = here.rooms.endAccess("canvas", removal(1));
  const conflict = () => here.rooms.endAccess("canvas", { ...removal(1), personId: "ann" });
  await expect(conflict()).rejects.toThrow("request id");
  await expect(here.rooms.door("canvas")).rejects.toThrow("paused during an access change");
  reply.resolve();
  expect(await Promise.all([first, retry])).toEqual([stored(1), stored(1)]);
  await expect(conflict()).rejects.toThrow("request id");
  expect(ann.connection()).toBe("open");
  ann.edit(edit("A1/x", "ann", [create("card")]));
  await hears(ann, "A1 saved");
  expect(here.batches).toHaveLength(2);
});

test("J12: failed and stale finds retry without closing the door, a timeout ends only that call", async () => {
  const here = openWorld();
  const remove = () => here.rooms.endAccess("canvas", removal(1));
  expect(await remove()).toEqual(stored(1));
  const door = await here.rooms.door("canvas");
  let tries = 0;
  here.finds(async (really) => {
    tries += 1;

    if (tries === 1) {
      throw new Error("unavailable");
    }

    return tries === 2 ? { tag: "found", start: 1, head: 0, edits: [] } : really();
  });
  const retry = remove();
  await passesUntil(here, () => tries === 3);
  expect(await retry).toEqual(stored(1));
  const missing = Promise.withResolvers<never>();
  let sent = 0;
  here.finds(() => {
    sent += 1;

    return missing.promise;
  });
  let done = false;

  const failed = remove().finally(() => {
    done = true;
  });

  await passesMs(here, openingAnswerMs - 1);
  expect(sent).toBe(1);
  await passesUntil(here, () => done);
  expect(await failed).toEqual({ tag: "not_yet" });
  expect(sent).toBe(accessLookup.tries);
  expect(door.isOpen()).toBe(true);
  expect(here.batches).toHaveLength(1);
});

test("S9: indexing older requests can outlast a claim while visitors save and retries share the tail", async () => {
  const here = openWith();

  for (let id = 1; id <= 8; id += 1) {
    expect(await here.rooms.endAccess("canvas", removal(id))).toEqual(stored(id));
  }

  await fills(here, [1, 2]);
  await becomes(() => isChecked(here), true);
  await settle();
  await here.rooms.reopen("canvas");
  const door = await here.rooms.door("canvas");
  const ann = await joined(here, "A", { position: 10 });
  let reads = 0;
  here.reads(async (place, after, really) => {
    reads += 1;

    if (reads === 1) {
      throw new Error("temporarily unavailable");
    }

    if (reads === 2) {
      return { tag: "entries", head: 0, entries: [] };
    }

    await here.clock.sleep(800, door.ended);
    const page = await really(place, after);

    return page.tag === "entries" ? { ...page, entries: page.entries.slice(0, 1) } : page;
  });
  const first = here.rooms.endAccess("canvas", removal(9));
  const again = here.rooms.endAccess("canvas", removal(9));
  const retained = here.rooms.endAccess("canvas", removal(1));
  await passesUntil(here, () => reads === 3);
  ann.edit(edit("A1/x", "ann", [create("during lookup")]));
  await hears(ann, "A1 saved");
  await passesUntil(here, () => reads >= 10);
  expect(door.isOpen()).toBe(true);
  await passesUntil(here, () => here.batches.length === 12);
  expect(await Promise.all([first, again, retained])).toEqual([stored(12), stored(12), stored(1)]);
  expect(reads).toBe(11);
});

test("S17: a retained request before a snapshot clears only its own shut-out", async () => {
  const here = openWith();
  expect(await here.rooms.endAccess("canvas", removal(1))).toEqual(stored(1));
  expect(await here.rooms.endAccess("canvas", removal(2))).toEqual(stored(2));
  await fills(here, [1, 2]);
  await becomes(() => isChecked(here), true);
  await settle();
  await here.rooms.reopen("canvas");
  here.out.shut("canvas", "ben", removal(1), "history");
  here.out.shut("canvas", "ben", removal(3), "history");
  await here.rooms.reached("canvas");
  await settle();
  expect(here.out.opened("canvas", "history")).toEqual([removal(3)]);
  expect(here.out.has("canvas", "ben")).toBe(true);
  expect(await here.rooms.endAccess("canvas", removal(3))).toEqual(stored(5));
  expect(here.out.has("canvas", "ben")).toBe(false);
});

test("S17: a restore and a different removal cannot clear a pending request", async () => {
  const here = openWorld();
  await here.rooms.reached("canvas");
  here.out.shut("canvas", "ben", removal(1), "history");
  await here.rooms.reopen("canvas");
  restore(here, 0);
  await here.rooms.reached("canvas");
  here.out.resolved("canvas", "history", removal(1), "stored");
  expect(here.out.has("canvas", "ben")).toBe(true);
  await passesMs(here, claims.lastsMs + clockMarginMs);
  expect(await here.rooms.endAccess("canvas", removal(2))).toEqual({
    ...stored(1),
    history: "restored",
  });
  expect(here.out.has("canvas", "ben")).toBe(true);
  expect(await here.rooms.endAccess("canvas", removal(1))).toEqual({
    ...stored(2),
    history: "restored",
  });
  expect(here.out.has("canvas", "ben")).toBe(false);
});

test("S9: trusted work for the same person survives a signed permission change", async () => {
  const here = openWorld();
  const ben = await joined(here, "B", { author: "ben" });
  const reply = Promise.withResolvers<void>();
  here.answer(async (batch, really) => {
    await reply.promise;

    return really(batch);
  });
  const changed = here.rooms.endAccess("canvas", { ...removal(1), endsRuns: false });
  await becomes(() => here.batches.length, 1);
  ben.say({ case: "ping", value: {} });
  ben.edit(edit("B1/x", "ben", [create("after")]));
  await hears(ben, "pong");
  reply.resolve();
  expect(await changed).toEqual(stored(1));
  await hears(ben, "B1 saved");
  expect(ben.savedAt).toEqual(["B1 at 2"]);
});

test("J12: a stale opening page cannot hide a removal below the claimed head", async () => {
  const here = openWorld();
  expect(await here.rooms.endAccess("canvas", removal(1))).toEqual(stored(1));
  await here.rooms.reopen("canvas");
  let attempts = 0;
  here.reads(async (place, after, read) => {
    attempts += 1;

    if (attempts === 1) {
      throw new Error("unavailable");
    }

    return attempts === 2 ? { tag: "entries", head: 0, entries: [] } : read(place, after);
  });
  const opening = here.rooms.door("canvas");
  await passesUntil(here, () => attempts === 3);
  expect((await opening).endedAt("ben")).toBe(1);
});

test("S2: a failed visitor opening leaves the same call free to take over", async () => {
  const here = openWorld();
  await joined(here, "A");
  const second = openRooms(here.host("second"));
  onTestFinished(() => second.stop());
  let attempts = 0;
  here.beforeClaim(async () => {
    attempts += 1;
  });
  const visitor = second.reached("canvas").catch(String);
  await becomes(() => attempts, 1);
  let done = false;

  const result = second.endAccess("canvas", removal(1), "owner_unreachable").finally(() => {
    done = true;
  });

  await passesUntil(here, () => done);
  expect(await visitor).toContain("another server has the canvas");
  expect(await result).toEqual(stored(1));
  const claimsBefore = attempts;
  expect((await second.door("canvas")).endedAt("ben")).toBe(1);
  expect(attempts).toBe(claimsBefore);
  expect(here.batches).toHaveLength(1);
});

test("S9: each queued removal has a full claim lifetime for its own save", async () => {
  const here = openWorld();
  const door = await here.rooms.door("canvas");
  here.answer(async (batch, save) => {
    await here.clock.sleep(3000, door.ended);

    return save(batch);
  });
  const first = here.rooms.endAccess("canvas", removal(1));
  const second = here.rooms.endAccess("canvas", { ...removal(2), personId: "ann" });
  await becomes(() => here.batches.length, 1);
  await passesMs(here, 6000);
  expect(await first).toEqual(stored(1));
  expect(await second).toEqual(stored(2));
  expect(door.ended.aborted).toBe(false);
});

test("J12: two-second history pages and retention checks stay outside S9", async () => {
  const here = openWith();
  expect(await here.rooms.endAccess("canvas", removal(1))).toEqual(stored(1));
  await fills(here, [1, 2]);
  await becomes(() => isChecked(here), true);
  await settle();
  await here.rooms.reopen("canvas");
  const door = await here.rooms.door("canvas");
  let pages = 0;
  here.reads(async (place, after, read) => {
    pages += 1;
    await here.clock.sleep(2000, door.ended);

    return read(place, after);
  });
  const fresh = here.rooms.endAccess("canvas", removal(2));
  await passesMs(here, 5000);
  expect(await fresh).toEqual(stored(4));
  expect(pages).toBe(1);
  here.finds(async (find) => {
    await here.clock.sleep(2000, door.ended);

    return find();
  });
  const retry = here.rooms.endAccess("canvas", removal(1));
  await passesMs(here, 5000);
  expect(await retry).toEqual(stored(1));
  expect(here.batches).toHaveLength(4);
});

test("S9: an unanswered edit lookup retries inside the removal deadline", async () => {
  const here = openWorld();
  const ben = await joined(here, "B", { author: "ben" });
  const reply = Promise.withResolvers<void>();
  here.answer(async (batch, save) => {
    const result = await save(batch);
    await reply.promise;

    return result;
  });
  ben.edit(edit("B1/x", "ben", [create("before")]));
  await becomes(() => here.batches.length, 1);
  let tries = 0;
  const missing = Promise.withResolvers<never>();
  here.finds((find) => {
    tries += 1;

    return tries === 1 ? missing.promise : find();
  });
  const call = here.rooms.endAccess("canvas", removal(1));
  reply.resolve();
  await becomes(() => tries, 1);
  await passesMs(here, accessLookup.answerMs + 1000);
  expect(tries).toBe(2);
  expect(await call).toEqual(stored(2));
  expect(ben.savedAt).toEqual(["B1 at 1"]);
});

test("S17: an id conflict in another history cannot cancel an earlier shut-out", async () => {
  const here = openWorld();
  const other = { ...removal(1), personId: "ann" };
  expect(await here.rooms.endAccess("canvas", other)).toEqual(stored(1));
  await here.rooms.reopen("canvas");
  here.out.shut("canvas", "ben", removal(1), "history", true);
  restore(here, 1);
  await here.rooms.reached("canvas");
  await settle();
  expect(here.out.has("canvas", "ben")).toBe(true);
  await expect(here.rooms.endAccess("canvas", removal(1))).rejects.toThrow("request id");
  expect(here.out.has("canvas", "ben")).toBe(true);
});

async function removesAfterSave() {
  const here = openWorld();
  const ben = await joined(here, "B", { author: "ben" });
  const ann = await joined(here, "A");
  const reply = Promise.withResolvers<void>();

  here.answer(async (batch, save) => {
    const result = await save(batch);
    await reply.promise;

    return result;
  });
  ben.edit(edit("B1/x", "ben", [create("before")]));
  await becomes(() => here.batches.length, 1);

  return { here, ann, reply, call: here.rooms.endAccess("canvas", removal(1)) };
}

test("S9: a removal outlasts an outage of four seconds, and nobody else has to leave", async () => {
  const { here, ann, reply, call } = await removesAfterSave();
  const backAt = here.clock.now() + 4000;

  here.finds((find) =>
    here.clock.now() < backAt ? Promise.reject(new Error("unavailable")) : find(),
  );
  reply.resolve();

  for (let ms = 0; ms < claims.lastsMs - 50; ms += 50) {
    await passesMs(here, 50);
  }

  expect(await call).toEqual(stored(2));
  expect(ann.connection()).toBe("open");
  expect(here.problems).toEqual([]);
});

test("S2: a removal hears not yet when its lookup gets no answer for a claim lifetime", async () => {
  const { here, reply, call } = await removesAfterSave();

  here.finds(() => Promise.withResolvers<never>().promise);
  reply.resolve();
  await passesMs(here, claims.lastsMs);
  expect(await call).toEqual({ tag: "not_yet" });
  await settle();
  expect(here.problems).toEqual([]);
});

test("S2: a removal that finds its claim taken hears not yet, and is no failure of the room", async () => {
  const { here, reply, call } = await removesAfterSave();

  here.finds(() => Promise.resolve({ tag: "other_fence", fence: 2 }));
  reply.resolve();
  expect(await call).toEqual({ tag: "not_yet" });
  await settle();
  expect(here.problems).toEqual([]);
});

test("J12: a repeated removal whose canvas was taken steps down without an alert", async () => {
  const here = openWorld();

  expect(await here.rooms.endAccess("canvas", removal(1))).toEqual(stored(1));
  const door = await here.rooms.door("canvas");
  here.finds(() => Promise.resolve({ tag: "other_fence", fence: 2 }));
  expect(await here.rooms.endAccess("canvas", removal(1))).toEqual({ tag: "not_yet" });
  expect(door.ended.aborted).toBe(true);
  expect(here.problems).toEqual([]);
});

test("S9: a removal indexing earlier requests steps down silently when its canvas is taken", async () => {
  const here = openWith();
  expect(await here.rooms.endAccess("canvas", removal(1))).toEqual(stored(1));
  await fills(here, [1, 2]);
  await becomes(() => isChecked(here), true);
  await settle();
  await here.rooms.reopen("canvas");
  const door = await here.rooms.door("canvas");
  here.finds(() => Promise.resolve({ tag: "other_fence", fence: 2 }));
  expect(await here.rooms.endAccess("canvas", removal(2))).toEqual({ tag: "not_yet" });
  expect(door.ended.aborted).toBe(true);
  expect(here.problems).toEqual([]);
});

test("S9: an unrelated failure after a stop during a removal is not swallowed", async () => {
  let interrupted: (() => Promise<void>) | undefined;

  const here = openWith({
    host: {
      nextTurn: async () => {
        const act = interrupted;
        interrupted = undefined;

        if (act !== undefined) {
          await act();
          throw new Error("unrelated failure");
        }

        await setImmediate();
      },
    },
  });

  expect(await here.rooms.endAccess("canvas", removal(1))).toEqual(stored(1));
  await fills(here, [1, 2]);
  await becomes(() => isChecked(here), true);
  await settle();
  await here.rooms.reopen("canvas");
  const door = await here.rooms.door("canvas");
  here.reads(async (place, after, read) => {
    const page = await read(place, after);

    return page.tag === "entries" ? { ...page, entries: page.entries.slice(0, 1) } : page;
  });
  interrupted = async () => {
    await here.another();
    await door.renew();
  };

  const call = here.rooms.endAccess("canvas", removal(2));
  expect(await call).toEqual({ tag: "not_yet" });
  await settle();
  expect(door.ended.aborted).toBe(true);
  expect(here.problems.map(({ error }) => String(error.cause))).toEqual([
    expect.stringContaining("unrelated failure"),
  ]);
});

test("S9: another failure during a removal still raises an alert", async () => {
  const { here, reply, call } = await removesAfterSave();

  here.finds(() => Promise.resolve({ tag: "found", head: 999, start: 1, edits: [] }));
  reply.resolve();
  expect(await call).toEqual({ tag: "not_yet" });
  await settle();
  expect(here.problems.map(({ error }) => String(error.cause))).toEqual([
    expect.stringContaining("the log changed before a removal"),
  ]);
});

test("J12: cancellation on the last lookup after stale answers steps down without an alert", async () => {
  const here = openWorld();

  expect(await here.rooms.endAccess("canvas", removal(1))).toEqual(stored(1));
  const door = await here.rooms.door("canvas");
  let tries = 0;
  const missing = Promise.withResolvers<never>();
  here.finds(() => {
    tries += 1;

    return tries < accessLookup.tries
      ? Promise.resolve({ tag: "found", start: 1, head: 0, edits: [] })
      : missing.promise;
  });
  const retry = here.rooms.endAccess("canvas", removal(1));

  await passesUntil(here, () => tries === accessLookup.tries);
  await here.another();
  await door.renew();
  expect(await retry).toEqual({ tag: "not_yet" });
  await settle();
  expect(door.ended.aborted).toBe(true);
  expect(here.problems).toEqual([]);
});

test("J12: a lookup that keeps failing during a removal still raises an alert", async () => {
  const here = openWorld();

  expect(await here.rooms.endAccess("canvas", removal(1))).toEqual(stored(1));
  let tries = 0;
  here.finds(() => {
    tries += 1;

    return Promise.reject(new Error("unavailable"));
  });
  const retry = here.rooms.endAccess("canvas", removal(1));

  await passesUntil(here, () => tries === accessLookup.tries);
  expect(await retry).toEqual({ tag: "not_yet" });
  await settle();
  expect(here.problems.map(({ error }) => String(error.cause))).toEqual([
    expect.stringContaining("could not check the retained log"),
  ]);
});
