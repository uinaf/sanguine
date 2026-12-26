import { expect, onTestFinished, test } from "vite-plus/test";

import type { ClaimingJournal, Owner, Snapshots } from "../src/journal.ts";
import {
  bytes,
  claimed,
  type Damage,
  isTaken,
  type Restoring,
  type Store,
} from "../../testing/src/suite.ts";
import { takes } from "../../testing/src/takes.ts";

export type SnapshotJournal = ClaimingJournal & Snapshots;

/** Changes a part without the journal. */
export type PartDamage = {
  losesPart: (canvas: string, name: string, number: number) => Promise<void>;
  changesPart: (canvas: string, name: string, number: number, bytes: Uint8Array) => Promise<void>;
  /** Writes all that the store has of one part over another one. */
  copiesPart: (
    canvas: string,
    parts: { from: [name: string, number: number]; to: [name: string, number: number] },
  ) => Promise<void>;
};

type SnapshotStore = Omit<Store, "open"> & { open: (canvas: string) => Promise<SnapshotJournal> };

export type SnapshotAdapter<Given extends SnapshotStore> = {
  newStore: () => Promise<Given>;
  damage: (store: Given) => Damage & PartDamage;
  restore: (store: Given) => Restoring;
};

type Answers = { tag: string };

const says = (answer: Promise<Answers>): Promise<string> =>
  answer.then(
    ({ tag }) => tag,
    () => "an error",
  );

async function listOf(
  journal: SnapshotJournal,
  { canvas, history }: Pick<Owner, "canvas" | "history">,
): Promise<string> {
  const list = await journal.listSnapshots({ canvas, history });

  return list.tag === "snapshots"
    ? list.snapshots.map(({ name, position, state }) => `${name} ${position} ${state}`).join(", ")
    : list.tag;
}

async function partOf(
  journal: SnapshotJournal,
  { canvas, history }: Pick<Owner, "canvas" | "history">,
  name: string,
  number: number,
): Promise<string> {
  const reading = await journal.readPart({ canvas, history }, name, number);

  return reading.tag === "part" ? reading.bytes.join() : reading.tag;
}

async function store(
  journal: SnapshotJournal,
  owner: Owner,
  name: string,
  position: number,
): Promise<string> {
  const { canvas } = owner;
  const begun = await says(journal.beginSnapshot(owner, name, position));

  if (begun !== "done") {
    return begun;
  }

  await journal.writePart({ canvas, name, number: 0, bytes: bytes(position, 0) });
  await journal.writePart({ canvas, name, number: 1, bytes: bytes(position, 1) });

  return says(journal.publishSnapshot(owner, name, 2));
}

async function check(
  journal: SnapshotJournal,
  owner: Owner,
  name: string,
  position: number,
): Promise<void> {
  expect(await store(journal, owner, name, position)).toBe("done");
  expect(await says(journal.storeVerdict(owner, name, true))).toBe("done");
}

/** What every adapter with snapshots must do. The names of the rules are those of `docs/rules.md`. */
export function testSnapshots<Given extends SnapshotStore>(adapter: SnapshotAdapter<Given>): void {
  async function opened() {
    const given = await adapter.newStore();

    onTestFinished(() => given.close());

    const journal = await given.open("canvas");
    const { batch } = await claimed(journal);
    const { canvas, history, fence } = batch;

    await journal.commit({ ...batch, entries: [1, 2, 3, 4, 5, 6].map((each) => bytes(each)) });

    return { store: given, journal, owner: { canvas, history, fence } };
  }

  test("nobody finds a snapshot before it is published, and then all of it", async () => {
    const { journal, owner } = await opened();
    const large = new Uint8Array(257 * 1024).fill(9);

    expect(await says(journal.beginSnapshot(owner, "a", 4))).toBe("done");
    expect(
      await says(journal.writePart({ canvas: "canvas", name: "a", number: 0, bytes: large })),
    ).toBe("done");
    expect(
      await says(journal.writePart({ canvas: "canvas", name: "a", number: 1, bytes: bytes(7, 8) })),
    ).toBe("done");
    expect([await listOf(journal, owner), await partOf(journal, owner, "a", 0)]).toEqual([
      "",
      "gone",
    ]);

    expect(await says(journal.publishSnapshot(owner, "a", 2))).toBe("done");
    expect(await journal.listSnapshots(owner)).toEqual({
      ...{ tag: "snapshots", head: 6, start: 1 },
      snapshots: [{ name: "a", position: 4, state: "stored", parts: 2 }],
    });

    const first = await journal.readPart(owner, "a", 0);

    expect(first.tag === "part" && Buffer.from(first.bytes).equals(large)).toBe(true);
    expect(await partOf(journal, owner, "a", 1)).toBe("7,8");
    expect(await says(journal.readPart(owner, "a", 2)), "a part that it never had").toBe(
      "an error",
    );
  });

  test("a snapshot is not published while a part is missing, or one is too many (P2)", async () => {
    const { journal, owner } = await opened();

    const write = (number: number) =>
      journal.writePart({ canvas: "canvas", name: "a", number, bytes: bytes(number) });

    await journal.beginSnapshot(owner, "a", 4);
    expect(await says(journal.publishSnapshot(owner, "a", 0)), "without a part").toBe("not_now");
    await write(0);
    await write(2);
    expect(await says(journal.publishSnapshot(owner, "a", 3)), "1 is missing").toBe("not_now");
    expect(await says(journal.publishSnapshot(owner, "a", 2)), "as many, but not these").toBe(
      "not_now",
    );
    await write(1);
    expect(await says(journal.publishSnapshot(owner, "a", 2)), "one too many").toBe("not_now");
    expect(await listOf(journal, owner)).toBe("");
    expect(await says(journal.publishSnapshot(owner, "a", 3))).toBe("done");
    await journal.storeVerdict(owner, "a", true);
    await journal.beginSnapshot(owner, "b", 5);

    for (const number of [0, Number.MAX_SAFE_INTEGER]) {
      await journal.writePart({ canvas: "canvas", name: "b", number, bytes: bytes(5) });
    }

    expect(await says(journal.publishSnapshot(owner, "b", 1)), "the largest number").toBe(
      "not_now",
    );
  });

  test("every step can be sent again when its answer was lost", async () => {
    const { journal, owner } = await opened();
    const part = { canvas: "canvas", name: "a", number: 0, bytes: bytes(7) };

    const twice = async (step: () => Promise<Answers>) => [await says(step()), await says(step())];

    expect(await twice(() => journal.beginSnapshot(owner, "a", 4))).toEqual(["done", "done"]);
    expect(await twice(() => journal.writePart(part))).toEqual(["done", "done"]);
    expect(await twice(() => journal.publishSnapshot(owner, "a", 1))).toEqual(["done", "done"]);
    expect(await twice(() => journal.storeVerdict(owner, "a", true))).toEqual(["done", "done"]);
    expect(await says(journal.publishSnapshot(owner, "a", 1)), "also later").toBe("done");
    expect(await listOf(journal, owner)).toBe("a 4 checked");
    expect(await partOf(journal, owner, "a", 0)).toBe("7");
    expect(await twice(() => journal.removeSnapshot(owner, "a", "damaged"))).toEqual([
      "done",
      "done",
    ]);
    expect(await listOf(journal, owner)).toBe("");
    await store(journal, owner, "b", 5);
    expect(await twice(() => journal.storeVerdict(owner, "b", false))).toEqual(["done", "done"]);
    expect(await listOf(journal, owner)).toBe("b 5 wrong");
  });

  test("a late part finds no place (P2)", async () => {
    const { journal, owner } = await opened();

    const late = (name: string) =>
      says(journal.writePart({ canvas: "canvas", name, number: 0, bytes: bytes(99) }));

    expect(await late("never begun")).toBe("not_now");
    await store(journal, owner, "a", 3);
    expect(await late("a"), "it is stored").toBe("not_now");
    await journal.storeVerdict(owner, "a", true);
    expect(await late("a"), "it is checked").toBe("not_now");
    expect(await partOf(journal, owner, "a", 0)).toBe("3,0");

    await journal.beginSnapshot(owner, "b", 4);

    const next = { ...owner, fence: (await takes(journal, "canvas")).fence };

    expect(await late("b"), "nobody else has begun one").toBe("done");
    await journal.beginSnapshot(next, "c", 5);
    expect(await late("b"), "a new owner has begun its own").toBe("not_now");
    await journal.removeSnapshot(next, "c", "damaged");
    expect(await late("c"), "it is removed").toBe("not_now");
  });

  test("an old owner and one of another history change nothing", async () => {
    const { store: given, journal, owner } = await opened();

    await check(journal, owner, "a", 2);
    await store(journal, owner, "b", 3);

    const { fence } = await takes(journal, "canvas");

    const answersOf = async (who: Owner) => [
      await says(journal.beginSnapshot(who, "c", 4)),
      await says(journal.publishSnapshot(who, "b", 2)),
      await says(journal.storeVerdict(who, "b", true)),
      await says(journal.removeSnapshot(who, "b", "damaged")),
    ];

    const fenced = ["fenced", "fenced", "fenced", "fenced"];

    expect(await answersOf(owner), "an old fence").toEqual(fenced);
    expect(await listOf(journal, owner)).toBe("b 3 stored, a 2 checked");

    await adapter.restore(given)("canvas", "restored", 6);
    expect(await answersOf({ ...owner, fence }), "an old history with the present fence").toEqual(
      fenced,
    );
    expect(await listOf(journal, { canvas: "canvas", history: "restored" })).toBe(
      "b 3 stored, a 2 checked",
    );
  });

  test("a reader checks its history first and its fence second (J10, J11)", async () => {
    const { store: given, journal, owner } = await opened();

    await store(journal, owner, "a", 2);

    const { fence } = await takes(journal, "canvas");
    const otherFence = { tag: "other_fence", fence };

    expect(await journal.listSnapshots(owner)).toEqual(otherFence);
    expect(await journal.readPart(owner, "a", 0)).toEqual(otherFence);
    await adapter.restore(given)("canvas", "restored", 6);

    const restored = { tag: "restored", history: "restored", earlier: [owner.history] };

    expect(await journal.listSnapshots(owner)).toEqual(restored);
    expect(await journal.readPart(owner, "a", 0)).toEqual(restored);
    expect(await says(journal.listSnapshots({ canvas: "nobody", history: "history" }))).toBe(
      "an error",
    );
  });

  test("no snapshot begins while another one waits for its check (P2)", async () => {
    const { journal, owner } = await opened();

    await store(journal, owner, "a", 2);
    expect(await says(journal.beginSnapshot(owner, "b", 4))).toBe("not_now");
    await journal.storeVerdict(owner, "a", true);
    expect(await says(journal.beginSnapshot(owner, "b", 4))).toBe("done");
  });

  test("a snapshot begins above the newest checked one, and not above the head (P2)", async () => {
    const { journal, owner } = await opened();
    const begins = (position: number) => says(journal.beginSnapshot(owner, "b", position));

    expect(await begins(0), "of an empty canvas").toBe("not_now");
    expect(await begins(7), "above the head").toBe("not_now");
    await check(journal, owner, "a", 3);
    expect(await begins(3)).toBe("not_now");
    expect(await begins(2)).toBe("not_now");
    expect(await begins(4)).toBe("done");
    expect(await begins(5), "the same name for another one").toBe("not_now");
    expect(await says(journal.beginSnapshot(owner, "a", 5)), "a name in use").toBe("not_now");
  });

  test("after two wrong ones in a row no other one begins (P2)", async () => {
    const { journal, owner } = await opened();

    const storeWrong = async (name: string, position: number) => {
      expect(await store(journal, owner, name, position)).toBe("done");
      expect(await says(journal.storeVerdict(owner, name, false))).toBe("done");
    };

    await storeWrong("a", 2);
    expect(await store(journal, owner, "b", 2), "at the place of a wrong one").toBe("done");
    await journal.storeVerdict(owner, "b", true);
    expect(await listOf(journal, owner), "a good one ends the row").toBe("b 2 checked");
    await storeWrong("c", 3);
    await storeWrong("d", 4);
    expect(await store(journal, owner, "e", 5)).toBe("not_now");
    expect(await says(journal.removeSnapshot(owner, "d", "damaged")), "a way around").toBe(
      "not_now",
    );
    expect(await listOf(journal, owner)).toBe("d 4 wrong, c 3 wrong, b 2 checked");
  });

  test("the operator allows the next one, and only after the wrong ones that they saw (P2)", async () => {
    const { journal, owner } = await opened();
    const { canvas, history } = owner;
    const allow = (...names: Array<string>) => says(journal.allowSnapshots(owner, names));

    const storeWrong = async (...names: Array<string>) => {
      for (const name of names) {
        await store(journal, owner, name, 3);
        expect(await says(journal.storeVerdict(owner, name, false))).toBe("done");
      }
    };

    await check(journal, owner, "good", 2);
    await storeWrong("a", "b");
    expect(await allow("a", "good"), "one of them is good").toBe("not_now");
    expect(
      await says(journal.allowSnapshots({ canvas, history: "another" }, ["a", "b"])),
      "another history",
    ).toBe("not_now");
    expect(await says(journal.allowSnapshots({ canvas: "nobody's", history }, ["a"]))).toBe(
      "not_now",
    );
    expect([await allow(), await allow("unused")], "nothing to remove").toEqual(["done", "done"]);
    expect(await store(journal, owner, "c", 3), "nothing has changed").toBe("not_now");
    expect([await allow("a", "a"), await allow("a", "b")]).toEqual(["done", "done"]);
    expect(await listOf(journal, owner)).toBe("good 2 checked");
    await storeWrong("c", "d");
    expect(await allow("a", "b"), "a late copy").toBe("done");
    expect(await store(journal, owner, "e", 3), "it allows nothing new").toBe("not_now");
    expect(await allow("c", "d")).toBe("done");
    expect(await store(journal, owner, "waits", 3)).toBe("done");
    expect(await allow("waits"), "it waits for its check").toBe("not_now");
  });

  test("a verdict is for a snapshot that waits, and counts once", async () => {
    const { journal, owner } = await opened();

    await journal.beginSnapshot(owner, "a", 2);
    expect(await says(journal.storeVerdict(owner, "a", true)), "not published").toBe("not_now");
    expect(await says(journal.storeVerdict(owner, "nobody", true))).toBe("not_now");
    await store(journal, owner, "a", 2);
    await journal.storeVerdict(owner, "a", true);
    expect(await says(journal.storeVerdict(owner, "a", false))).toBe("not_now");
    expect(await listOf(journal, owner)).toBe("a 2 checked");
  });

  test("a part that is missing or changed is damaged, and the others are not (P8)", async () => {
    const { store: given, journal, owner } = await opened();
    const { losesPart, changesPart, copiesPart } = adapter.damage(given);

    await check(journal, owner, "a", 2);
    await store(journal, owner, "b", 3);
    await changesPart("canvas", "a", 0, bytes(2, 1));
    await losesPart("canvas", "b", 1);
    await copiesPart("canvas", { from: ["a", 1], to: ["b", 0] });
    expect([
      await partOf(journal, owner, "a", 0),
      await partOf(journal, owner, "a", 1),
      await partOf(journal, owner, "b", 0),
      await partOf(journal, owner, "b", 1),
    ]).toEqual(["damaged", "2,1", "damaged", "damaged"]);
  });

  test("a checked snapshot is replaced only when two newer ones are checked (P7)", async () => {
    const { journal, owner } = await opened();
    const replaced = (name: string) => says(journal.removeSnapshot(owner, name, "replaced"));

    await check(journal, owner, "a", 1);
    await check(journal, owner, "b", 2);
    await store(journal, owner, "c", 3);
    expect(await replaced("a"), "one newer one still waits").toBe("not_now");
    await journal.storeVerdict(owner, "c", true);
    expect([await replaced("c"), await replaced("b")]).toEqual(["not_now", "not_now"]);
    expect(await partOf(journal, owner, "a", 0)).toBe("1,0");
    expect(await replaced("a")).toBe("done");
    expect(await partOf(journal, owner, "a", 1), "for somebody who still reads it").toBe("gone");
    expect(await listOf(journal, owner)).toBe("c 3 checked, b 2 checked");
  });

  test("the last snapshot that can open a canvas stays, also when it is damaged (P8)", async () => {
    const { store: given, journal, owner } = await opened();
    const { loses } = adapter.damage(given);
    const damaged = (name: string) => says(journal.removeSnapshot(owner, name, "damaged"));

    await check(journal, owner, "a", 1);
    await check(journal, owner, "b", 3);
    await loses({ canvas: "canvas", log: "" }, 1);
    await loses({ canvas: "canvas", log: "" }, 2);
    expect(await journal.listSnapshots(owner)).toMatchObject({ start: 3 });
    expect(await damaged("b"), "the entry after the other one is gone").toBe("not_now");
    await check(journal, owner, "c", 4);
    expect(await damaged("b"), "a newer one can open it").toBe("done");
    expect(await damaged("c")).toBe("not_now");
    await store(journal, owner, "d", 5);
    expect(await damaged("d"), "nobody has checked it yet").toBe("done");
    expect(await listOf(journal, owner)).toBe("c 4 checked, a 1 checked");
  });

  test("no snapshot begins before the start of the log, because nobody could check it", async () => {
    const { store: given, journal, owner } = await opened();
    const { loses } = adapter.damage(given);

    await loses({ canvas: "canvas", log: "" }, 1);
    await loses({ canvas: "canvas", log: "" }, 2);
    expect(await says(journal.beginSnapshot(owner, "a", 2))).toBe("not_now");
    expect(await says(journal.beginSnapshot(owner, "a", 3))).toBe("done");
  });

  test("a snapshot never gets the parts of an older one with its name", async () => {
    const { journal, owner } = await opened();

    await store(journal, owner, "a", 2);
    await journal.removeSnapshot(owner, "a", "damaged");
    expect(await says(journal.beginSnapshot(owner, "a", 4))).toBe("not_now");
  });

  test("the only snapshot can go while the log starts at entry 1 (P8)", async () => {
    const { journal, owner } = await opened();

    await check(journal, owner, "a", 3);
    expect(await says(journal.removeSnapshot(owner, "a", "damaged"))).toBe("done");
    expect(await store(journal, owner, "b", 3), "a new one at the same position").toBe("done");
  });

  test("the parts of a snapshot that is gone are deleted one by one, and no others", async () => {
    const { journal, owner } = await opened();
    const deletes = () => says(journal.deleteLeftover("canvas"));

    await check(journal, owner, "a", 2);
    await store(journal, owner, "b", 3);
    await journal.removeSnapshot(owner, "b", "damaged");
    await journal.beginSnapshot(owner, "c", 4);
    await journal.writePart({ canvas: "canvas", name: "c", number: 0, bytes: bytes(4) });
    expect([await deletes(), await deletes(), await deletes()]).toEqual([
      "deleted",
      "deleted",
      "nothing_left",
    ]);
    expect(await partOf(journal, owner, "a", 1)).toBe("2,1");
    expect(await says(journal.publishSnapshot(owner, "c", 1)), "it is still being written").toBe(
      "done",
    );
  });

  test("two canvases can have a snapshot with one name", async () => {
    const { store: given, journal, owner } = await opened();
    const other = await given.open("other");
    const { batch } = await claimed(other, "other");

    await other.commit(batch);
    await store(journal, owner, "a", 3);
    await store(other, batch, "a", 2);
    await other.removeSnapshot(batch, "a", "damaged");
    expect(await says(other.deleteLeftover("other"))).toBe("deleted");
    expect(await says(other.deleteLeftover("other"))).toBe("deleted");
    expect(await listOf(other, batch)).toBe("");
    expect(await listOf(journal, owner)).toBe("a 3 stored");
    expect(await partOf(journal, owner, "a", 0)).toBe("3,0");
    await journal.removeSnapshot(owner, "a", "damaged");
    expect(await says(other.deleteLeftover("other")), "the other canvas has some").toBe(
      "nothing_left",
    );
  });

  test("a name that a database cannot keep, and a number that is none, are refused", async () => {
    const { journal, owner } = await opened();
    const half = "a\ud800";
    const part = { canvas: "canvas", name: "a", number: 0, bytes: bytes(1) };

    await store(journal, owner, "a", 2);

    const calls: Record<string, () => Promise<Answers>> = {
      begin: () => journal.beginSnapshot(owner, half, 2),
      "begin on a canvas": () => journal.beginSnapshot({ ...owner, canvas: half }, "b", 2),
      "begin at a half": () => journal.beginSnapshot(owner, "b", 1.5),
      write: () => journal.writePart({ ...part, name: half }),
      "write on a canvas": () => journal.writePart({ ...part, canvas: half }),
      "write one byte too much": () =>
        journal.writePart({ ...part, bytes: new Uint8Array(257 * 1024 + 1) }),
      "write before the first": () => journal.writePart({ ...part, number: -1 }),
      publish: () => journal.publishSnapshot(owner, half, 1),
      "publish no number": () => journal.publishSnapshot(owner, "a", Number.NaN),
      verdict: () => journal.storeVerdict(owner, half, true),
      remove: () => journal.removeSnapshot(owner, half, "damaged"),
      allow: () => journal.allowSnapshots(owner, ["a", half]),
      "allow in a history": () => journal.allowSnapshots({ ...owner, history: half }, ["a"]),
      "delete a leftover": () => journal.deleteLeftover(half),
      list: () => journal.listSnapshots({ ...owner, history: half }),
      read: () => journal.readPart(owner, half, 0),
      "read a half": () => journal.readPart(owner, "a", 0.5),
    };

    for (const [name, call] of Object.entries(calls)) {
      expect(await isTaken(call()), name).toBe(false);
    }
  });
}
