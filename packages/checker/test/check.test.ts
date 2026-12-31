import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as nextTurn } from "node:timers/promises";
import { gzipSync } from "node:zlib";

import {
  type SnapshotPart,
  decodeSnapshotPart,
  encodeSnapshotPart,
} from "@sanguine.build/proto/v1";
import { ask, type Core, openCore, type Proposal } from "@sanguine.build/core";
import type { Place, SnapshotPlace } from "@sanguine.build/journal";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";
import { packPart } from "@sanguine.build/proto/v1/pack";
import { expect, onTestFinished, test } from "vite-plus/test";

import "../../core/test/whole.ts";
import { create, decide, edit, set, stored } from "../../core/test/words.ts";
import { settings } from "../../journal/test/sqlite-file.ts";
import { readBuilt } from "../../../tools/built.ts";
import { type AwayCore, type Check, type Checked, checkSnapshot, Lost } from "../src/check.ts";
import { openThread } from "../src/thread.ts";
import { takes } from "../../testing/src/takes.ts";

const module = await WebAssembly.compile(await readBuilt("core"));

function takeParts(core: Core): Array<Uint8Array> {
  const parts: Array<Uint8Array> = [];

  for (;;) {
    const output = ask(core, { case: "snapshot", value: { part: parts.length } });

    if (output.case !== "part") {
      throw new Error(`the core gave ${output.case} and no part`);
    }

    parts.push(output.value.part);

    if (!output.value.more) {
      return parts;
    }
  }
}

function changed(bytes: Uint8Array, change: (part: SnapshotPart) => SnapshotPart): Uint8Array {
  const part = decodeSnapshotPart(bytes);
  const made = part.ok ? encodeSnapshotPart(change(part.value)) : part;

  if (!made.ok) {
    throw new Error("the test made a wrong part");
  }

  return "bytes" in made ? made.bytes : bytes;
}

async function newCanvas() {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-checker-"));
  const database = new DatabaseSync(join(folder, "canvas.db"));

  database.exec(settings);
  onTestFinished(async () => {
    database.close();
    await rm(folder, { recursive: true });
  });

  const journal = openSqliteJournal(database, () => "history");
  const core = await openCore(module);
  const { history, fence } = await takes(journal, "canvas");
  const owner = { canvas: "canvas", history, fence };
  const asked: Array<string> = [];
  const { signal } = new AbortController();
  let head = 0;

  const watched: Check["journal"] = {
    read: (from: Place, after: number) => {
      asked.push(`read after ${after}`);

      return journal.read(from, after);
    },
    listSnapshots: (from: SnapshotPlace) => journal.listSnapshots(from),
    readPart: (from: SnapshotPlace, name: string, number: number) => {
      asked.push(`${name} ${number}`);

      return journal.readPart(from, name, number);
    },
  };

  const save = async (...proposals: ReadonlyArray<Proposal>): Promise<void> => {
    const output = ask(core, decide(...proposals));

    if (output.case !== "toStore") {
      throw new Error(`the core gave ${output.case} and nothing to store`);
    }

    const { entries, expectedHead } = output.value;

    await journal.commit({ ...owner, log: "", expectedHead, batchId: randomUUID(), entries });
    head = expectedHead + entries.length;
    ask(core, stored(head));
  };

  return {
    ...{ database, journal, owner, asked, save },
    head: () => head,
    snapshot: async (
      name: string,
      change: (parts: Array<Uint8Array>) => Array<Uint8Array> = (parts) => parts,
      pack = packPart,
    ): Promise<void> => {
      const parts = change(takeParts(core));

      await journal.beginSnapshot(owner, name, head);

      for (const [number, bytes] of parts.entries()) {
        await journal.writePart({ canvas: "canvas", name, number, bytes: await pack(bytes) });
      }

      expect(await journal.publishSnapshot(owner, name, parts.length)).toEqual({ tag: "done" });
    },
    check: (name: string, other: Partial<Check> = {}): Promise<Checked> =>
      checkSnapshot({
        ...{ journal: watched, place: owner, name, stopped: signal },
        openCore: () => openThread(module),
        sleep: async () => {},
        ...other,
      }),
  };
}

type Canvas = Awaited<ReturnType<typeof newCanvas>>;

async function addCards({ save, head }: Canvas, count = 600): Promise<void> {
  const from = head();

  for (let at = 1; at <= count; at += 200) {
    await save(
      ...Array.from({ length: 200 }, (_, index) => {
        const number = from + at + index;

        return edit(`A${number}/x`, "ann", [create(`c${number}`, { text: "x".repeat(1000) })]);
      }),
    );
  }
}

const good = { outcome: { tag: "good" }, damaged: new Set() };

test("a snapshot that says what the log says is good, also when the log goes on", async () => {
  const canvas = await newCanvas();

  await addCards(canvas);
  await canvas.snapshot("a");
  await canvas.save(edit("A601/x", "ann", [set("c1", "text", "later")]));
  expect(await canvas.check("a")).toEqual(good);
  expect(
    canvas.asked.filter((each) => each.startsWith("a ")).length,
    "parts of the snapshot",
  ).toBeGreaterThan(1);
});

test("a check starts from the newest checked snapshot, and never from another one", async () => {
  const canvas = await newCanvas();
  const { journal, owner, asked } = canvas;

  await addCards(canvas, 200);
  await canvas.snapshot("a");
  await journal.storeVerdict(owner, "a", true);
  await canvas.save(edit("A201/x", "ann", [set("c1", "text", "two")]));
  await canvas.snapshot("b");
  await journal.storeVerdict(owner, "b", false);
  await canvas.save(edit("A202/x", "ann", [set("c1", "text", "three")]));
  await canvas.snapshot("c");
  expect(await canvas.check("c")).toEqual(good);
  expect(asked.filter((each) => each.startsWith("read"))).toEqual(["read after 200"]);
  expect(asked.some((each) => each.startsWith("b "))).toBe(false);
});

const oneLess = (parts: Array<Uint8Array>): Array<Uint8Array> => parts.slice(0, -1);

const otherText = ([first, ...others]: Array<Uint8Array>): Array<Uint8Array> => [
  changed(first ?? new Uint8Array(), (part) => ({
    ...part,
    objects: part.objects.map((object, index) =>
      index === 0
        ? {
            ...object,
            fields: object.fields.map((field) => ({
              ...field,
              value: { kind: { case: "text", value: "never written" } },
            })),
          }
        : object,
    ),
  })),
  ...others,
];

test.each<[string, (parts: Array<Uint8Array>) => Array<Uint8Array>, string]>([
  ["another text", otherText, "part 0 is not what the log gives"],
  ["no last part", oneLess, "is not the last one"],
  [
    "a part that nobody can read",
    ([, ...others]) => [new Uint8Array([8, 2, 255]), ...others],
    "cannot read part 0",
  ],
  ["its parts in another order", (parts) => parts.toReversed(), "has the number of another part"],
])("a snapshot with %s is wrong", async (_, change, why) => {
  const canvas = await newCanvas();

  await addCards(canvas);
  await canvas.snapshot("a", change);

  const { outcome } = await canvas.check("a");

  expect(outcome).toEqual({ tag: "wrong", message: expect.stringContaining(why) });
});

test("a part that unpacks to more than 256 KiB is wrong, and so is one that was never packed", async () => {
  for (const bytes of [gzipSync(new Uint8Array(2 ** 24)), new Uint8Array(100)]) {
    const canvas = await newCanvas();

    await addCards(canvas, 1);
    await canvas.snapshot("a", undefined, async () => bytes);
    expect((await canvas.check("a")).outcome).toEqual({
      tag: "wrong",
      message: "part 0 does not unpack, or has more than 256 KiB",
    });
  }
});

test("a damaged snapshot gets no verdict, and nobody starts from one", async () => {
  const canvas = await newCanvas();
  const { database, journal, owner } = canvas;

  const damage = (name: string) =>
    database.prepare("UPDATE snapshot_part SET bytes = x'00' WHERE name = ?").run(name);

  await addCards(canvas, 200);
  await canvas.snapshot("a");
  await journal.storeVerdict(owner, "a", true);
  await canvas.save(edit("A201/x", "ann", [set("c1", "text", "two")]));
  await canvas.snapshot("b");
  damage("a");
  expect(await canvas.check("b"), "from entry 1").toEqual({ ...good, damaged: new Set(["a"]) });
  damage("b");
  expect(await canvas.check("b")).toEqual({
    ...{ outcome: { tag: "damaged" }, damaged: new Set(["a"]) },
  });
});

test("a check without a start says so", async () => {
  const canvas = await newCanvas();

  await addCards(canvas, 200);
  await canvas.snapshot("a");
  canvas.database.exec("DELETE FROM entry WHERE position < 100");
  expect((await canvas.check("a")).outcome).toMatchObject({ tag: "failed", why: "start" });
  expect(canvas.asked, "nobody reads what is gone").toEqual([]);
});

test("an entry that the core does not take is no fault of the snapshot", async () => {
  const canvas = await newCanvas();

  await addCards(canvas, 200);
  await canvas.snapshot("a");
  canvas.database.exec("UPDATE entry SET entry = x'00' WHERE position = 7");
  expect((await canvas.check("a")).outcome).toMatchObject({ tag: "failed", why: "entry" });
});

test("a snapshot in a format of another version gets no verdict", async () => {
  const canvas = await newCanvas();

  await addCards(canvas, 200);
  await canvas.snapshot("a", (parts) =>
    parts.map((part) => changed(part, (whole) => ({ ...whole, format: 3 }))),
  );
  expect((await canvas.check("a")).outcome).toEqual({
    ...{ tag: "failed", why: "format" },
    message: 'The snapshot "a" has format 3. This version needs format 2.',
  });
});

test.each<[string, string, (canvas: Canvas) => Promise<object> | void]>([
  ["another server owns the canvas", "other_fence", ({ journal }) => takes(journal, "canvas")],
  [
    "a restore came",
    "restored",
    ({ database }) => database.exec("UPDATE canvas SET history = 'second'"),
  ],
  [
    "somebody removed the snapshot",
    "gone",
    ({ journal, owner }) => journal.removeSnapshot(owner, "a", "damaged"),
  ],
])("a check ends without a verdict when %s in between", async (_, why, happens) => {
  const canvas = await newCanvas();

  await addCards(canvas);
  await canvas.snapshot("a");

  const { journal } = canvas;
  let isDone = false;

  const { outcome } = await canvas.check("a", {
    journal: {
      read: (from, after) => journal.read(from, after),
      listSnapshots: (from) => journal.listSnapshots(from),
      readPart: async (from, name, number) => {
        if (number === 1 && !isDone) {
          isDone = true;
          await happens(canvas);
        }

        return journal.readPart(from, name, number);
      },
    },
  });

  expect(outcome).toEqual({ tag: "over", why });
});

const lostCore = (why: Lost["why"]): AwayCore => ({
  version: openThreadVersion,
  step: () => Promise.reject(new Lost(why, "it is lost")),
  [Symbol.asyncDispose]: async () => {},
});

const openThreadVersion = (await openCore(module)).version;

test("a check that loses its core begins again, and gives up after three attempts", async () => {
  const canvas = await newCanvas();
  let opened = 0;

  await addCards(canvas, 200);
  await canvas.snapshot("a");

  const check = (losses: number) => {
    opened = 0;

    return canvas.check("a", {
      openCore: () => {
        opened += 1;

        return opened <= losses ? lostCore("silence") : openThread(module);
      },
    });
  };

  expect(await check(2)).toEqual(good);
  expect(await check(3)).toMatchObject({ outcome: { tag: "failed", why: "lost" } });
  expect(opened).toBe(3);
});

test("a journal that does not answer is asked again", async () => {
  const canvas = await newCanvas();
  const { journal } = canvas;
  let asked = 0;

  await addCards(canvas, 200);
  await canvas.snapshot("a");
  expect(
    await canvas.check("a", {
      journal: {
        ...{ listSnapshots: journal.listSnapshots, readPart: journal.readPart },
        read: async (from, after) => {
          asked += 1;

          if (asked === 1) {
            throw new Error("the database is away");
          }

          return journal.read(from, after);
        },
      },
    }),
  ).toEqual(good);
});

test("a log that starts later than before is no verdict, and the check begins again", async () => {
  const canvas = await newCanvas();
  const { journal } = canvas;
  let asked = 0;

  await addCards(canvas, 200);
  await canvas.snapshot("a");
  expect(
    await canvas.check("a", {
      journal: {
        ...{ listSnapshots: journal.listSnapshots, readPart: journal.readPart },
        read: async (from, after) => {
          asked += 1;

          return asked === 1 ? { tag: "starts_at", position: 50 } : journal.read(from, after);
        },
      },
    }),
  ).toEqual(good);
});

const never = async (): Promise<never> => Promise.withResolvers<never>().promise;

test.each<[string, (canvas: Canvas, stop: () => void) => Partial<Check>]>([
  [
    "before it begins",
    (_, stop) => {
      stop();

      return {};
    },
  ],
  [
    "while the journal lists the snapshots",
    ({ journal }, stop) => ({
      journal: {
        ...{ read: journal.read, readPart: journal.readPart },
        listSnapshots: async (from) => {
          stop();

          return journal.listSnapshots(from);
        },
      },
    }),
  ],
  [
    "while the journal gives no answer",
    ({ journal }, stop) => ({
      journal: {
        ...{ read: journal.read, readPart: journal.readPart },
        listSnapshots: async () => {
          setImmediate(stop);

          return never();
        },
      },
    }),
  ],
  [
    "between two attempts, by a sleep that ends early",
    ({ journal }, stop) => ({
      journal: {
        ...{ read: journal.read, readPart: journal.readPart },
        listSnapshots: () => {
          throw new Error("the database is away");
        },
      },
      sleep: async () => {
        stop();
      },
    }),
  ],
  [
    "between two attempts, by a sleep that throws",
    ({ journal }, stop) => ({
      journal: {
        ...{ read: journal.read, readPart: journal.readPart },
        listSnapshots: () => Promise.reject(new Error("the database is away")),
      },
      sleep: async () => {
        stop();
        throw new Error("the sleep was stopped");
      },
    }),
  ],
])("a check that is stopped %s ends, and opens no core", async (_, when) => {
  const canvas = await newCanvas();
  const stop = new AbortController();
  let opened = 0;

  await addCards(canvas, 200);
  await canvas.snapshot("a");

  const { outcome } = await canvas.check("a", {
    stopped: stop.signal,
    openCore: () => {
      opened += 1;

      return openThread(module);
    },
    ...when(canvas, () => {
      stop.abort();
    }),
  });

  await new Promise(setImmediate);
  expect({ outcome, opened }).toEqual({ outcome: { tag: "over", why: "stopped" }, opened: 0 });
});

test("a late journal page never reaches a stopped thread", async () => {
  const canvas = await newCanvas();
  const stop = new AbortController();
  const reading = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  let steps = 0;
  await addCards(canvas, 200);
  await canvas.snapshot("a");

  const checking = canvas.check("a", {
    stopped: stop.signal,
    journal: {
      ...canvas.journal,
      read: async (place, after) => {
        const page = await canvas.journal.read(place, after);
        reading.resolve();
        await release.promise;

        return page;
      },
    },
    openCore: () => {
      const thread = openThread(module);

      return {
        ...thread,
        step: (input) => {
          steps += 1;

          return thread.step(input);
        },
        [Symbol.asyncDispose]: async () => {
          await thread[Symbol.asyncDispose]();
          closed.resolve();
        },
      };
    },
  });

  await reading.promise;
  stop.abort();
  expect((await checking).outcome).toEqual({ tag: "over", why: "stopped" });
  await closed.promise;
  release.resolve();
  await nextTurn();
  expect(steps).toBe(0);
});

test("a check that is stopped lets its thread go", async () => {
  const canvas = await newCanvas();
  const stop = new AbortController();
  let isLetGo = false;

  await addCards(canvas, 200);
  await canvas.snapshot("a");

  const { outcome } = await canvas.check("a", {
    stopped: stop.signal,
    openCore: () => {
      const answer = Promise.withResolvers<Uint8Array>();

      return {
        version: openThreadVersion,
        step: () => {
          stop.abort();

          return answer.promise;
        },
        [Symbol.asyncDispose]: async () => {
          isLetGo = true;
          answer.reject(new Lost("gone", "it was let go"));
        },
      };
    },
  });

  expect({ outcome, isLetGo }).toEqual({ outcome: { tag: "over", why: "stopped" }, isLetGo: true });
});
