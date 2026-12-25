import { getEventListeners } from "node:events";
import { setImmediate as settle } from "node:timers/promises";

import { expect, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import { keptEachTime } from "../../room/test/kept.ts";
import { type Bytes, toHex } from "../src/digest.ts";
import type { Files } from "../src/files.ts";
import { openMemory } from "../src/memory.ts";
import { openQuota } from "../src/quota.ts";
import { readRevision } from "../src/revision.ts";
import { openSaves, type Room, type Sending } from "../src/saves.ts";
import { findWhole } from "../src/stored.ts";
import { revisionIn, saveOf } from "./save.ts";

const bytes = (text: string): Bytes => new TextEncoder().encode(text);

type World = Awaited<ReturnType<typeof newWorld>>;

async function* listNothing(): AsyncGenerator<[]> {}

async function newWorld() {
  const stored = new Map<string, Bytes>();
  const logs = new Map<string, Array<Sending>>();
  const steps: Array<string> = [];
  const ended = new AbortController();
  const closed = new Set<string>();

  const hooks = {
    put: async (): Promise<void> => {},
    renew: async (): Promise<void> => {},
    send: async (): Promise<"stored" | "too large" | "stepped down"> => "stored",
    free: 1024 ** 4,
  };

  const files: Files = {
    put: async (name, content) => {
      steps.push("put");
      await hooks.put();
      stored.set(name, new Uint8Array(content));
    },
    get: async (name) => stored.get(name) ?? "missing",
    list: listNothing,
    space: async () => ({ free: hooks.free, size: 1024 ** 4 }),
  };

  const room: Room = {
    history: "now",
    ended: ended.signal,
    isOpen: ({ run }) => !closed.has(run),
    find: async (log, random) => {
      steps.push("find");

      return logs.get(log)?.find(({ edit }) => toHex(edit.random) === toHex(random))?.edit;
    },
    head: async (log) => logs.get(log)?.length ?? 0,
    read: async (log, position) => logs.get(log)?.[position - 1]?.entry,
    renew: async () => {
      steps.push("renew");
      await hooks.renew();
    },
    send: async (sending) => {
      steps.push("send");

      const end = await hooks.send();
      const log = logs.get(sending.log) ?? [];

      if (end === "stored") {
        expect(sending.expectedHead).toBe(log.length);
        logs.set(sending.log, [...log, sending]);
      }

      return end;
    },
  };

  const open = await openQuota(files, { tell: () => {} });

  const space = await open("c");
  const memory = openMemory();
  const saves = openSaves({ canvas: "c", room, files, space, memory, now: () => 7 });

  const lookBack = (stopped = new AbortController().signal) =>
    findWhole({ canvas: "c", logs: room, files, memory, stopped }, "page");

  return { saves, lookBack, space, memory, stored, logs, steps, ended, closed, hooks };
}

const entriesIn = (world: World) =>
  (world.logs.get("page") ?? []).map(({ entry }) => readRevision(entry));

const page = { "index.html": "one", "a.css": "red" };

test("a save stores its files first and its entry last", async () => {
  const world = await newWorld();
  const answer = await world.saves.save(await saveOf(page));

  expect(answer).toMatchObject({ tag: "saved", damaged: [] });
  expect(world.steps).toEqual(["find", "put", "put", "send"]);
  expect(entriesIn(world)).toMatchObject([{ author: "ada", saveId: "s1", savedAt: 7, base: null }]);
});

test("the same save again gets the same revision, and stores nothing", async () => {
  const world = await newWorld();
  const first = await world.saves.save(await saveOf(page));

  world.steps.length = 0;

  const again = await world.saves.save(await saveOf(page));

  expect(world.steps).toEqual(["find"]);
  expect(again).toEqual(first);
  expect(world.stored.size).toBe(2);
  expect(entriesIn(world)).toHaveLength(1);
});

test("the same save twice at once is stored once", async () => {
  const world = await newWorld();
  const save = await saveOf(page);
  const [one, other] = await Promise.all([world.saves.save(save), world.saves.save(save)]);

  expect(one).toEqual(other);
  expect(entriesIn(world)).toHaveLength(1);
});

test("the same id with another content is refused, and the id of another author is another save", async () => {
  const world = await newWorld();
  const base = revisionIn(await world.saves.save(await saveOf(page)));
  const other = { ...page, "a.css": "blue" };

  expect(await world.saves.save(await saveOf(other))).toEqual({
    tag: "refused",
    why: { tag: "other_request" },
  });
  expect(await world.saves.save(await saveOf(other, { author: "bo", base }))).toMatchObject({
    tag: "saved",
  });
});

test("a known save names the files that are damaged now", async () => {
  const world = await newWorld();

  await world.saves.save(await saveOf(page));

  const { files } = entriesIn(world)[0] ?? { files: [] };
  const name = files.find(({ path }) => path === "a.css")?.name ?? "none";
  const key = [...world.stored.keys()].find((stored) => stored.endsWith(name)) ?? "none";

  world.stored.set(key, bytes("re"));
  expect(await world.saves.save(await saveOf(page))).toMatchObject({
    ...{ tag: "saved", damaged: ["a.css"] },
  });
});

test("the newest whole revision is found, at most 20 back", async () => {
  const world = await newWorld();

  expect(await world.lookBack()).toEqual({ tag: "none" });

  const whole = revisionIn(await world.saves.save(await saveOf({ "index.html": "0" })));
  const kept = new Set(world.stored.keys());
  let base = whole;

  const damageAll = (): void => {
    world.stored.forEach((_, name) => {
      if (!kept.has(name)) {
        world.stored.set(name, bytes("damaged"));
      }
    });
  };

  for (let time = 1; time < 20; time += 1) {
    const save = await saveOf({ "index.html": `${time}` }, { saveId: `n${time}`, base });

    base = revisionIn(await world.saves.save(save));
  }

  expect(await world.lookBack()).toEqual({ tag: "whole", revision: base });
  damageAll();
  expect(await world.lookBack()).toEqual({ tag: "whole", revision: whole });
  await world.saves.save(await saveOf({ "index.html": "20" }, { saveId: "n20", base }));
  damageAll();
  expect(await world.lookBack()).toEqual({ tag: "none" });
  expect(await world.lookBack(AbortSignal.abort())).toEqual({ tag: "stopped" });
  await expectNothingHeld(world);
});

test("a file of the base is used again, also under another path, after it was checked", async () => {
  const world = await newWorld();
  const base = revisionIn(await world.saves.save(await saveOf(page)));
  const next = { "index.html": "two", "b.css": "red" };
  const save = await saveOf(next, { saveId: "s2", base, kept: ["b.css"] });

  world.stored.forEach((_, name) => world.stored.set(name, bytes("damaged")));
  expect(await world.saves.save(save)).toEqual({ tag: "send", paths: ["b.css"] });
  expect(world.stored.size).toBe(2);
  world.stored.forEach((_, name) => world.stored.set(name, bytes("red")));
  expect(await world.saves.save(save)).toMatchObject({ tag: "saved" });
  expect(world.stored.size).toBe(3);
});

test("a save on an old base hears who saved, what changed, and what both changed", async () => {
  const world = await newWorld();
  const old = { "index.html": "one", "a.css": "red", "b.css": "red" };
  const base = revisionIn(await world.saves.save(await saveOf(old)));

  const newest = revisionIn(
    await world.saves.save(
      await saveOf(
        { "index.html": "two", "a.css": "red", "c.css": "new" },
        { author: "bo", saveId: "s2", base },
      ),
    ),
  );

  expect(
    await world.saves.save(
      await saveOf(
        { "index.html": "three", "a.css": "blue", "b.css": "red" },
        { saveId: "s3", base },
      ),
    ),
  ).toEqual({
    tag: "refused",
    why: {
      ...{ tag: "newer", revision: newest, author: "bo", savedAt: 7 },
      ...{ changed: ["b.css", "c.css", "index.html"], both: ["index.html"] },
    },
  });
  expect(world.stored.size).toBe(4);
});

test.for([
  ["a bad tree", { start: "none.html" }, { tag: "no_start", start: "none.html" }],
  ["an unknown base", { base: `1-${"0".repeat(64)}` }, { tag: "unknown_base" }],
] as const)(
  "%s is refused only after the journal said that the claim holds",
  async ([, rest, why]) => {
    const world = await newWorld();

    expect(await world.saves.save(await saveOf(page, rest))).toEqual({ tag: "refused", why });
    expect(world.steps).toEqual(["find", "renew"]);
  },
);

test("a save that lost its claim before the refusal hears nothing final", async () => {
  const world = await newWorld();

  world.hooks.renew = async () => world.ended.abort();
  expect(await world.saves.save(await saveOf(page, { start: "none.html" }))).toEqual({
    tag: "open",
  });
});

test.for<[string, string]>([
  ["is empty", ""],
  ["has a zero character", "a\0b"],
  ["has half of a character", "a\ud800"],
  ["has more than 512 bytes", "é".repeat(257)],
])("a name that %s is refused before anything is stored", async ([, name]) => {
  for (const what of ["artifact", "saveId", "runtime"] as const) {
    const world = await newWorld();
    const answer = await world.saves.save(await saveOf(page, { [what]: name }));

    expect(world.steps).toEqual(what === "artifact" ? ["renew"] : ["find", "renew"]);
    expect(answer).toEqual({ tag: "refused", why: { tag: "bad_name", what } });
  }
});

test("a name of 512 bytes is accepted", async () => {
  const world = await newWorld();
  const save = await saveOf(page, { artifact: "é".repeat(256) });

  expect(await world.saves.save(save)).toMatchObject({ tag: "saved" });
});

test("a content with another digest is refused, and nothing is stored", async () => {
  const world = await newWorld();
  const save = await saveOf(page);

  const files = save.files.map((file) => ({ ...file, content: async () => bytes("one") }));

  expect(await world.saves.save({ ...save, files })).toEqual({
    ...{ tag: "refused", why: { tag: "wrong_content", path: "a.css" } },
  });
  expect(world.stored.size).toBe(0);
});

test("a file that lands after the claim was lost is named by no entry", async () => {
  const world = await newWorld();

  world.hooks.put = async () => {
    if (world.steps.filter((step) => step === "put").length === 2) {
      world.ended.abort();
    }
  };

  const answer = await world.saves.save(await saveOf(page));

  expect(world.steps).toEqual(["find", "put", "put"]);
  expect(answer).toEqual({ tag: "open" });
  expect(world.stored.size).toBe(2);
});

test("a save from another history is only looked up", async () => {
  const world = await newWorld();
  const first = await world.saves.save(await saveOf(page));
  const old = { history: "before" };

  expect(await world.saves.save(await saveOf(page, old))).toEqual(first);
  expect(await world.saves.save(await saveOf({ "index.html": "two" }, old))).toMatchObject({
    why: { tag: "other_request" },
  });
  world.steps.length = 0;
  expect(await world.saves.save(await saveOf(page, { ...old, saveId: "s2" }))).toEqual({
    tag: "unknown",
  });
  expect(world.steps).toEqual(["renew", "find"]);
});

test("a full disk is not a refusal: the same save can come again", async () => {
  const world = await newWorld();

  world.hooks.free = 0;
  expect(await world.saves.save(await saveOf(page))).toMatchObject({ tag: "full", what: "disk" });
  expect(world.steps).toEqual(["find"]);
  world.hooks.free = 1024 ** 4;
  expect(await world.saves.save(await saveOf(page))).toMatchObject({ tag: "saved" });
});

async function hangingSave() {
  const save = await saveOf(page);
  const { promise: started, resolve: isStarted } = Promise.withResolvers<void>();

  const content = (stopped: AbortSignal) => {
    const { promise, reject } = Promise.withResolvers<Bytes>();

    stopped.addEventListener("abort", () => reject(new Error("the upload was cut")));
    isStarted();

    return promise;
  };

  return { save: { ...save, files: save.files.map((file) => ({ ...file, content })) }, started };
}

const everything = 64 * 1024 * 1024;

async function expectNothingHeld({ memory, space, ended }: World): Promise<void> {
  expect(await memory.take(everything, AbortSignal.timeout(100))).toMatchObject({ tag: "slot" });
  expect(await space.reserve([everything])).toMatchObject({ tag: "reserved" });
  expect(getEventListeners(ended.signal, "abort")).toHaveLength(0);
}

test("a removal drops an upload at once and gives its id back", async () => {
  const world = await newWorld();
  const { save, started } = await hangingSave();
  const answer = world.saves.save(save);

  await started;
  world.closed.add("r1");
  expect(await world.saves.drain(({ run }) => run === "r2")).toEqual([]);
  expect(await world.saves.drain(({ run }) => run === "r1")).toEqual(["s1"]);
  expect(await answer).toEqual({ tag: "open" });
  expect(world.steps).toEqual([]);
  expect(await world.saves.drain(() => true)).toEqual([]);
  await expectNothingHeld(world);
});

test("a lost claim ends an upload, and a save that comes after it does nothing", async () => {
  const world = await newWorld();
  const { save, started } = await hangingSave();
  const answer = world.saves.save(save);

  await started;
  world.ended.abort();
  expect(await answer).toEqual({ tag: "open" });
  expect(await world.saves.save(await saveOf(page))).toEqual({ tag: "open" });
  expect(world.steps).toEqual([]);
});

test("a claim that is lost during the first file stops the second one", async () => {
  const world = await newWorld();

  world.hooks.put = async () => world.ended.abort();
  expect(await world.saves.save(await saveOf(page))).toEqual({ tag: "open" });
  expect(world.stored.size).toBe(1);
  await expectNothingHeld(world);
});

const failingUpload = async (): Promise<never> => {
  throw new Error("the line is cut");
};

test("an upload that fails is an error, and holds nothing", async () => {
  const world = await newWorld();
  const save = await saveOf(page);

  const files = save.files.map((file) => ({ ...file, content: failingUpload }));

  await expect(world.saves.save({ ...save, files })).rejects.toThrow("the line is cut");
  await expectNothingHeld(world);
});

test("a file with another size than the save says is refused", async () => {
  const world = await newWorld();
  const save = await saveOf(page);
  const files = save.files.map((file) => ({ ...file, size: file.size - 1 }));

  expect(await world.saves.save({ ...save, files })).toMatchObject({
    why: { tag: "wrong_content", path: "index.html" },
  });
});

test("a save without new bytes waits for the memory to read its largest file", async () => {
  const world = await newWorld();
  const tree = { "index.html": "x".repeat(5000) };
  const base = revisionIn(await world.saves.save(await saveOf(tree)));
  const other = await world.memory.take(everything - 8191, new AbortController().signal);

  world.steps.length = 0;

  const rest = { saveId: "s2", base, runtime: "other", kept: ["index.html"] };
  const answer = world.saves.save(await saveOf(tree, rest));

  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  expect(world.steps).toEqual([]);

  if (other.tag === "slot") {
    other.release();
  }

  expect(await answer).toMatchObject({ tag: "saved" });
  expect(world.steps).toEqual(["find", "send"]);
});

test("a save of an artifact that ended stays in no memory", async () => {
  const world = await newWorld();
  const save = await saveOf(page);

  const kept = await keptEachTime(async (time) => {
    await world.saves.save({ ...save, artifact: `page ${time}` });
    world.logs.clear();
    world.stored.clear();
    world.steps.length = 0;
  });

  expect(kept).toBe(0);
});

test("a removal gives back the id of a save that the journal did not end", async () => {
  const world = await newWorld();
  const { promise: held, resolve: answerNow } = Promise.withResolvers<"stepped down">();
  const { promise: sent, resolve: isSent } = Promise.withResolvers<void>();

  world.hooks.send = () => {
    isSent();

    return held;
  };

  const answer = world.saves.save(await saveOf(page));

  await sent;

  const drained = world.saves.drain(() => true);

  answerNow("stepped down");
  expect(await drained).toEqual(["s1"]);
  expect(await answer).toEqual({ tag: "open" });
});

test("an entry that is too large is not refused by a server that lost its claim", async () => {
  const world = await newWorld();

  world.hooks.send = async () => "too large";
  world.hooks.renew = async () => world.ended.abort();
  expect(await world.saves.save(await saveOf(page))).toEqual({ tag: "open" });
});

test("a removal waits for the final answer to an entry that was sent", async () => {
  const world = await newWorld();
  const { promise: held, resolve: answerNow } = Promise.withResolvers<"stored">();
  const { promise: sent, resolve: isSent } = Promise.withResolvers<void>();

  world.hooks.send = () => {
    isSent();

    return held;
  };

  const answer = world.saves.save(await saveOf(page));

  await sent;
  world.closed.add("r1");

  let isDrained = false;

  const drained = world.saves
    .drain(() => true)
    .then((open) => {
      isDrained = true;

      return open;
    });

  await settle();
  expect(isDrained).toBe(false);
  answerNow("stored");
  expect(await drained).toEqual([]);
  expect(await answer).toMatchObject({ tag: "saved" });
});

test("a door that closed during the last file stops the entry", async () => {
  const world = await newWorld();

  world.hooks.put = async () => {
    world.closed.add("r1");
  };

  expect(await world.saves.save(await saveOf({ "index.html": "one" }))).toEqual({ tag: "open" });
  expect(world.steps).toEqual(["find", "put"]);
});

test.for([
  ["stepped down", { tag: "open" }],
  ["too large", { tag: "refused", why: { tag: "entry_too_large" } }],
] as const)("the journal ends a save with %s", async ([end, answer]) => {
  const world = await newWorld();

  world.hooks.send = async () => end;
  expect(await world.saves.save(await saveOf(page))).toEqual(answer);
  expect(world.steps.at(-1)).toBe(end === "too large" ? "renew" : "send");
});
