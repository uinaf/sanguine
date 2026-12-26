import type { Answer, Batch } from "@sanguine.build/journal";
import { afterEach, describe, expect, test } from "vite-plus/test";

import { person, planner } from "../../authors.ts";
import { type Disk, openMemory, openSqlite } from "../src/storage.ts";
import { memoryWires, socketWires, type Wires } from "../src/wire.ts";
import { takes } from "../../../packages/testing/src/takes.ts";

const bytes = (...content: Array<number>): Uint8Array => new Uint8Array(content);

const batch = (id: string, expectedHead: number, more: Partial<Batch> = {}): Batch => ({
  ...{ canvas: "canvas", log: "", history: "history", fence: 1, expectedHead, batchId: id },
  entries: [bytes(expectedHead + 1)],
  ...more,
});

describe.each([
  ["the fake journal", openMemory],
  ["the real journal", (_: ReadonlyArray<string>, now: () => number) => openSqlite(now)],
])("%s", (_, open) => {
  let disk: Disk | undefined;

  afterEach(() => {
    disk?.close();
    disk = undefined;
  });

  function start() {
    disk = open(["canvas", "another"], () => 0);

    return { disk, ...disk.open() };
  }

  const steps: ReadonlyArray<[string, Batch, Answer]> = [
    ["a new batch", batch("a", 0, { entries: [bytes(1), bytes(2)] }), { tag: "stored", head: 2 }],
    ["the same batch again", batch("a", 0), { tag: "stored", head: 2 }],
    ["another batch on an old head", batch("b", 0), { tag: "conflict", head: 2 }],
    ["another batch on a head to come", batch("b", 3), { tag: "conflict", head: 2 }],
    ["the next batch", batch("b", 2), { tag: "stored", head: 3 }],
    ["an older batch again", batch("a", 0), { tag: "conflict", head: 3 }],
    ["another history", batch("c", 3, { history: "other" }), { tag: "fenced", fence: 1 }],
    ["an old fence", batch("c", 3, { fence: 0 }), { tag: "fenced", fence: 1 }],
    ["an old fence with a known batch", batch("b", 2, { fence: 0 }), { tag: "fenced", fence: 1 }],
  ];

  test("answers like section 1 of the rules", async () => {
    const { disk: opened, journal } = start();

    expect(await takes(journal, "canvas")).toEqual({
      ...{ history: "history", fence: 1, head: 0, earlier: [], wasFree: true },
    });

    for (const [name, asked, answer] of steps) {
      expect(await journal.commit(asked), name).toEqual(answer);
    }

    expect(opened.read("canvas", 1)).toEqual([bytes(2), bytes(3)]);

    const from = { canvas: "canvas", log: "", history: "history" };

    expect(await journal.read(from, 1)).toEqual({
      tag: "entries",
      head: 3,
      entries: [
        { position: 2, entry: bytes(2) },
        { position: 3, entry: bytes(3) },
      ],
    });
    expect(await journal.read({ ...from, fence: 1 }, 3)).toEqual({
      ...{ tag: "entries", head: 3, entries: [] },
    });
    expect(await journal.read({ ...from, fence: 2 }, 0)).toEqual({ tag: "other_fence", fence: 1 });
    expect(await journal.read({ ...from, history: "other", fence: 2 }, 0)).toEqual({
      ...{ tag: "restored", history: "history", earlier: [] },
    });
  });

  test("a second server gets the next fence, and the first one stores nothing more", async () => {
    const { disk: opened, journal } = start();
    const second = opened.open();

    await takes(journal, "canvas");
    await journal.commit(batch("a", 0));

    expect(await takes(second.journal, "canvas")).toMatchObject({ fence: 2, head: 1 });
    expect(await journal.commit(batch("a", 0))).toEqual({ tag: "fenced", fence: 2 });
    expect(await journal.commit(batch("b", 1))).toEqual({ tag: "fenced", fence: 2 });
    expect(await second.journal.commit(batch("b", 1, { fence: 2 }))).toMatchObject({ head: 2 });
  });

  test("after a restore, the old history stores nothing, and what was cut is gone", async () => {
    const { disk: opened, journal } = start();

    const edit = (random: number, digest: number) => ({
      ...{ madeAt: 0, random: bytes(random), digest: bytes(digest) },
    });

    const old = { canvas: "canvas", log: "", history: "history" };
    const now = { ...old, history: "second" };

    await takes(journal, "canvas");

    for (const position of [1, 2, 3]) {
      const edits = [{ ...edit(position, position), position }];

      expect(await journal.commit(batch(`b${position}`, position - 1, { edits }))).toMatchObject({
        tag: "stored",
      });
      await journal.beginSnapshot({ ...old, fence: 1 }, `s${position}`, position);
      await journal.writePart({
        canvas: "canvas",
        name: `s${position}`,
        number: 0,
        bytes: bytes(1),
      });
      await journal.publishSnapshot({ ...old, fence: 1 }, `s${position}`, 1);
      await journal.storeVerdict({ ...old, fence: 1 }, `s${position}`, true);
    }

    opened.restore("canvas", "second", 2);

    const restored = { tag: "restored", history: "second", earlier: ["history"] };

    expect(opened.read("canvas", 0)).toEqual([bytes(1), bytes(2)]);
    expect(await journal.commit(batch("b4", 3))).toEqual({ tag: "fenced", fence: 1 });
    expect(await journal.read(old, 0)).toEqual(restored);
    expect(await journal.find(old, [edit(1, 1)])).toEqual(restored);
    expect(await journal.renew({ ...old, fence: 1 })).toBe("lost");

    const second = opened.open();

    expect(await takes(second.journal, "canvas")).toEqual({
      ...{ history: "second", fence: 2, head: 2, wasFree: false },
      earlier: [{ history: "history", backTo: 2 }],
    });
    expect(await second.journal.find(now, [edit(2, 2), edit(3, 3)])).toEqual({
      ...{ tag: "found", head: 2, start: 1 },
      edits: [{ position: 2, digest: bytes(2) }, undefined],
    });
    expect(await second.journal.listSnapshots(now)).toMatchObject({
      snapshots: [{ name: "s2" }, { name: "s1" }],
    });
    expect(
      await second.journal.commit(
        batch("b3", 2, { history: "second", fence: 2, edits: [{ ...edit(3, 3), position: 3 }] }),
      ),
    ).toEqual({ tag: "stored", head: 3 });

    opened.restore("canvas", "third", 1);
    expect(await journal.read(old, 0)).toEqual({
      ...{ tag: "restored", history: "third", earlier: ["history", "second"] },
    });
    expect((await takes(second.journal, "canvas")).earlier).toEqual([
      { history: "history", backTo: 2 },
      { history: "second", backTo: 1 },
    ]);
  });

  test("a canvas that was given back stays free after a restore", async () => {
    const { disk: opened, journal } = start();

    await takes(journal, "canvas");
    await journal.giveBack({ canvas: "canvas", history: "history", fence: 1 }, true);
    opened.restore("canvas", "second", 0);
    expect(await takes(journal, "canvas")).toMatchObject({ history: "second", wasFree: true });
  });

  test("a claim forgets nothing, and every server knows a client id", async () => {
    const { disk: opened, clients } = start();

    expect(await clients.knows("canvas", "id-1", person)).toBe(false);
    await clients.remember("canvas", "id-1", person);
    expect(await opened.open().clients.knows("canvas", "id-1", person)).toBe(true);
    expect(await clients.knows("canvas", "id-1", planner), "somebody else").toBe(false);
  });

  test("a snapshot is found once it is published, replaced, and damaged past the journal", async () => {
    const { disk: opened, journal } = start();

    await takes(journal, "canvas");
    await journal.commit(batch("a", 0, { entries: [1, 2, 3, 4, 5].map((each) => bytes(each)) }));

    const owner = { canvas: "canvas", history: "history", fence: 1 };
    const heard: Array<string> = [];

    const say = async (answer: Promise<{ tag: string }>) => {
      heard.push((await answer).tag);
    };

    const take = async (name: string, position: number) => {
      await say(journal.beginSnapshot(owner, name, position));
      await say(journal.publishSnapshot(owner, name, 1));
      await say(journal.writePart({ canvas: "canvas", name, number: 0, bytes: bytes(position) }));
      await say(journal.publishSnapshot(owner, name, 1));
    };

    const list = async () => {
      const known = await journal.listSnapshots(owner);

      return known.tag === "snapshots"
        ? known.snapshots.map(({ name, state }) => `${name} ${state}`)
        : [known.tag];
    };

    await say(journal.beginSnapshot(owner, "x", 6));
    await say(journal.beginSnapshot({ ...owner, fence: 0 }, "x", 1));

    for (const [index, name] of ["one", "two", "three"].entries()) {
      await take(name, index + 1);
      await say(journal.beginSnapshot(owner, "x", 5));
      await say(journal.storeVerdict(owner, name, true));
      await say(journal.beginSnapshot(owner, "x", index + 1));
    }

    const step = ["done", "not_now", "done", "done", "not_now", "done", "not_now"];

    expect(heard.splice(0)).toEqual(["not_now", "fenced", ...step, ...step, ...step]);
    await say(journal.removeSnapshot(owner, "two", "replaced"));
    await say(journal.removeSnapshot(owner, "one", "replaced"));
    await say(journal.readPart(owner, "one", 0));
    await say(journal.beginSnapshot(owner, "one", 4));
    await say(journal.deleteLeftover("canvas"));
    await say(journal.deleteLeftover("canvas"));
    expect(heard.splice(0)).toEqual([
      ...["not_now", "done", "gone", "not_now", "deleted", "nothing_left"],
    ]);
    expect(opened.damage("canvas", "newest", "badly packed")).toBe(1);
    await say(journal.readPart(owner, "three", 0));
    await say(journal.readPart(owner, "two", 0));
    expect(opened.damage("canvas", "all", "changed")).toBe(2);
    await say(journal.readPart(owner, "three", 0));
    expect(opened.damage("canvas", "all", "missing")).toBe(2);
    await say(journal.readPart(owner, "two", 0));
    expect(heard.splice(0)).toEqual(["part", "part", "damaged", "damaged"]);
    await say(journal.removeSnapshot(owner, "three", "damaged"));
    await take("four", 4);
    await say(journal.storeVerdict(owner, "four", false));
    await take("five", 4);
    await say(journal.storeVerdict(owner, "five", false));
    await say(journal.removeSnapshot(owner, "five", "damaged"));
    await say(journal.beginSnapshot(owner, "six", 5));
    expect((await list()).toSorted()).toEqual(["five wrong", "four wrong", "two checked"]);
    expect(heard.at(-1)).toBe("not_now");
  });

  test("two canvases never touch each other", async () => {
    const { disk: opened, journal, clients } = start();

    await takes(journal, "canvas");
    await takes(journal, "another");
    await clients.remember("canvas", "id-1", person);
    await journal.commit(batch("a", 0));

    expect(await takes(journal, "another")).toMatchObject({ fence: 2, head: 0 });
    expect(await clients.knows("another", "id-1", person)).toBe(false);
    expect(await journal.commit(batch("b", 1))).toEqual({ tag: "stored", head: 2 });
    expect([opened.read("canvas", 0), opened.read("another", 0)]).toEqual([
      [bytes(1), bytes(2)],
      [],
    ]);
  });
});

test("the fake journal refuses a canvas that nobody told it about", async () => {
  const { journal } = openMemory(["canvas"], () => 0).open();

  await expect(journal.claim("another", "a", "1")).rejects.toThrow(
    'the case has no canvas "another"',
  );
  await expect(journal.read({ canvas: "canvas", log: "", history: "history" }, 0)).rejects.toThrow(
    "nobody has claimed",
  );
});

const openWires: ReadonlyArray<[string, () => Promise<Wires>]> = [
  ["the fake wire", async () => memoryWires()],
  ["the real socket", socketWires],
];

test.each(openWires)("%s carries bytes both ways, in order", async (_, open) => {
  const wires = await open();
  const wire = wires.connect();

  await wire.opened;
  expect(
    await Promise.all([
      wire.carry("tab", bytes(1)),
      wire.carry("tab", bytes()),
      wire.carry("server", bytes(2, 3)),
      wire.carry("tab", bytes(4)),
    ]),
  ).toEqual([bytes(1), bytes(), bytes(2, 3), bytes(4)]);
  await wire.close("server");
  await wires.knock();
  await wires.close();
});
