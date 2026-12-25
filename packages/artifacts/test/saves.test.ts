import { getEventListeners } from "node:events";
import { setImmediate as settle } from "node:timers/promises";

import { expect, onTestFinished, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import { keptEachTime } from "../../room/test/kept.ts";
import { limits } from "../src/budget.ts";
import { type Bytes, toHex } from "../src/digest.ts";
import type { Files } from "../src/files.ts";
import { type Memory, openMemory } from "../src/memory.ts";
import { openQuota } from "../src/quota.ts";
import { readRevision, writeRevision } from "../src/revision.ts";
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
    get: async (): Promise<void> => {},
    found: (): void => {},
    tookOrWaits: (): void => {},
    renew: async (): Promise<void> => {},
    send: async (_: Sending): Promise<"stored" | "too large" | "stepped down"> => "stored",
    free: 1024 ** 4,
  };

  const files: Files = {
    put: async (name, content) => {
      steps.push("put");
      await hooks.put();
      stored.set(name, new Uint8Array(content));
    },
    get: async (name) => {
      await hooks.get();

      return stored.get(name) ?? "missing";
    },
    list: listNothing,
    space: async () => ({ free: hooks.free, size: 1024 ** 4 }),
  };

  const room: Room = {
    history: "now",
    ended: ended.signal,
    isOpen: ({ run }) => !closed.has(run),
    find: async (log, random) => {
      steps.push("find");
      hooks.found();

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

      const end = await hooks.send(sending);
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
  const { take } = openMemory();

  const memory: Memory = {
    take: (bytes, stopped) => {
      const place = take(bytes, stopped);

      hooks.tookOrWaits();

      return place;
    },
  };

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

test("a save that the log already shows is not called saved while it still waits", async () => {
  const world = await newWorld();
  const save = await saveOf(page);
  const { promise: isStored, resolve: store } = Promise.withResolvers<void>();
  const heard: Array<string> = [];

  world.hooks.send = async (sending) => {
    if (sending.log === "page") {
      world.logs.set("page", [sending]);
      await isStored;
      world.logs.delete("page");
    }

    return "stored";
  };

  const first = world.saves.save(save);

  await expect.poll(() => world.logs.has("page")).toBe(true);

  const again = world.saves.save(save).then((answer) => {
    heard.push(answer.tag);

    return answer;
  });

  for (const artifact of ["other", "another"]) {
    await world.saves.save(await saveOf(page, { artifact }));
  }

  expect(heard, "the same save, after two whole saves of others").toEqual([]);
  store();
  expect(await again).toEqual(await first);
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
  for (const what of ["artifact", "author", "saveId", "runtime"] as const) {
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

test("a file with a digest that no content has is refused, and not asked for again", async () => {
  const world = await newWorld();
  const save = await saveOf(page, { kept: ["a.css"] });

  for (const digest of ["xyz", "A".repeat(64), "a".repeat(63)]) {
    const files = save.files.map((file) => (file.path === "a.css" ? { ...file, digest } : file));

    expect(await world.saves.save({ ...save, files })).toEqual({
      ...{ tag: "refused", why: { tag: "bad_digest", path: "a.css" } },
    });
  }

  expect(world.stored.size).toBe(0);
});

test("a file of the base with a wrong size is asked for, and then refused", async () => {
  const world = await newWorld();
  const base = revisionIn(await world.saves.save(await saveOf(page)));
  const next = await saveOf(page, { saveId: "s2", base, kept: ["a.css"] });
  const wrong = { size: 0 };
  const files = next.files.map((file) => (file.path === "a.css" ? { ...file, ...wrong } : file));

  expect(await world.saves.save({ ...next, files })).toEqual({ tag: "send", paths: ["a.css"] });
  expect(
    await world.saves.save({
      ...next,
      files: files.map((file) => ({ ...file, content: async () => bytes("red") })),
    }),
  ).toMatchObject({ why: { tag: "wrong_content" } });
  expect(entriesIn(world)).toHaveLength(1);
});

test("two files with one content and two sizes are not one file", async () => {
  const world = await newWorld();
  const save = await saveOf({ "index.html": "one", "b.html": "one" }, { kept: ["b.html"] });
  const files = save.files.map((file) => (file.path === "b.html" ? { ...file, size: 0 } : file));

  expect(await world.saves.save({ ...save, files })).toEqual({ tag: "send", paths: ["b.html"] });
});

test("only the files of the base that the save names are read", async () => {
  const world = await newWorld();
  const base = revisionIn(await world.saves.save(await saveOf(page)));
  let reads = 0;

  world.hooks.get = async () => {
    reads += 1;
  };

  const rest = { saveId: "s2", base, kept: ["index.html"] };

  revisionIn(await world.saves.save(await saveOf({ "index.html": "one" }, rest)));
  expect(reads).toBe(1);
});

test("a first save of an artifact that exists already hears of the newer one", async () => {
  const world = await newWorld();
  const revision = revisionIn(await world.saves.save(await saveOf(page)));

  expect(await world.saves.save(await saveOf(page, { saveId: "s2" }))).toMatchObject({
    why: {
      tag: "newer",
      revision,
      changed: ["a.css", "index.html"],
      both: ["a.css", "index.html"],
    },
  });
});

test("the id of a save for a person never changes", async () => {
  const world = await newWorld();

  await world.saves.save(await saveOf(page));
  expect(toHex(world.logs.get("page")?.[0]?.edit.random ?? bytes(""))).toBe(
    "352becf09386d4550b983e9b9c4bcf21",
  );
});

test("a claim that is lost at the last file of a check leaves no answer", async () => {
  const world = await newWorld();

  await world.saves.save(await saveOf(page));

  let reads = 0;

  world.hooks.get = async () => {
    reads += 1;

    if (reads === 2) {
      world.ended.abort();
    }
  };

  expect(await world.saves.save(await saveOf(page))).toEqual({ tag: "open" });

  const stop = new AbortController();

  reads = 0;
  world.hooks.get = async () => {
    reads += 1;

    if (reads === 2) {
      stop.abort();
    }
  };

  expect(await world.lookBack(stop.signal)).toEqual({ tag: "stopped" });

  const late = new AbortController();
  const nothing = (await newWorld()).lookBack(late.signal);

  late.abort();
  expect(await nothing).toEqual({ tag: "stopped" });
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

test.for<[string, (world: World) => void]>([
  ["a Stop", ({ closed }) => void closed.add("r1")],
  ["a lost claim", ({ ended }) => ended.abort()],
])("a save from another history is not called unknown after %s", async ([, end]) => {
  for (const rest of [{}, { start: "none.html" }]) {
    const world = await newWorld();
    const save = await saveOf(page, { ...rest, history: "before" });

    world.hooks.found = () => end(world);
    expect(await world.saves.save(save)).toEqual({ tag: "open" });
  }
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

test("a refused save waits for no memory, and holds up no small save behind it", async () => {
  const world = await newWorld();
  const files = [{ path: "index.html", digest: "a".repeat(64), size: 10 * 1024 * 1024 }];
  const bad = { ...(await saveOf(page, { saveId: "s2", start: "none.html" })), files };
  const heard: Array<string> = [];

  await world.memory.take(everything - 3 * 4096, new AbortController().signal);

  const good = await saveOf(page);

  const inLine = Promise.withResolvers<void>();

  const hear = async (save: typeof good): Promise<void> => {
    heard.push((await world.saves.save(save)).tag);
  };

  world.hooks.tookOrWaits = inLine.resolve;

  const refused = hear(bad);

  await Promise.race([refused, inLine.promise]);

  const both = Promise.all([refused, hear(good)]);

  await Promise.race([
    both,
    new Promise((resolve) => {
      setTimeout(resolve, 5000);
    }),
  ]);
  expect(heard.toSorted()).toEqual(["refused", "saved"]);
});

test("a save that is refused today but was stored waits for the memory to be read", async () => {
  const world = await newWorld();
  const first = await world.saves.save(await saveOf(page));
  const { pathBytes } = limits;
  let reads = 0;

  onTestFinished(() => {
    limits.pathBytes = pathBytes;
  });
  limits.pathBytes = 5;
  world.hooks.get = async () => {
    reads += 1;
  };

  const all = await world.memory.take(everything, new AbortController().signal);
  const again = world.saves.save(await saveOf(page));

  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  expect(reads).toBe(0);

  if (all.tag === "slot") {
    all.release();
  }

  expect(await again).toEqual(first);
  expect(await world.saves.save(await saveOf(page, { saveId: "s2" }))).toMatchObject({
    why: { tag: "bad_path" },
  });
  expect(await world.saves.save(await saveOf(page, { saveId: "s2", history: "old" }))).toEqual({
    tag: "unknown",
  });
  await expectNothingHeld(world);
});

test("a stored file that no longer fits into the memory is not read, and not an error", async () => {
  const world = await newWorld();

  await world.saves.save(await saveOf(page));

  const stored = (world.logs.get("page") ?? []).map((sending) => {
    const { files, ...rest } = readRevision(sending.entry);
    const large = { ...rest, files: files.map((file) => ({ ...file, size: everything + 1 })) };
    const written = writeRevision(large);

    return written.tag === "entry" ? { ...sending, entry: written.entry } : expect.fail();
  });

  const { pathBytes } = limits;

  onTestFinished(() => {
    limits.pathBytes = pathBytes;
  });
  limits.pathBytes = 5;
  world.logs.set("page", stored);
  expect(await world.saves.save(await saveOf(page))).toEqual({ tag: "busy" });
});

test("a tree with any number of files and any size is refused, and never throws", async () => {
  const world = await newWorld();
  const [file] = (await saveOf({ "index.html": "one" })).files;
  const save = await saveOf(page);

  for (const size of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER]) {
    const files = save.files.map((each) => ({ ...each, size }));

    expect(await world.saves.save({ ...save, files }), `${size}`).toMatchObject({ tag: "refused" });
  }

  const files = Array.from({ length: 200_000 }, () => file ?? expect.fail());

  expect(await world.saves.save({ ...save, files })).toMatchObject({
    why: { tag: "too_many_files" },
  });
  await expectNothingHeld(world);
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

test("an entry that is too large is not refused when the door closed meanwhile", async () => {
  const world = await newWorld();

  world.hooks.send = async () => {
    world.closed.add("r1");

    return "too large";
  };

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
