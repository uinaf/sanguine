import { maxBytes } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test, type TestContext } from "vitest";

import type {
  Answer,
  Batch,
  Claim,
  ClaimingJournal,
  ClientIds,
  ClientOwner,
  EditId,
  Extension,
  Journal,
  Known,
  Owner,
  Place,
  Why,
} from "@sanguine.build/journal";
import { takes } from "./takes.ts";
import { type Step, steps } from "./steps.ts";

const claimMs = 5000;
const mostOwners = 1000;

export type Store = {
  /** The journal that has this canvas. A store may keep each canvas in a place of its own. */
  open: (canvas: string) => Promise<ClaimingJournal>;
  /** The client ids beside this journal. */
  clients: (canvas: string) => Promise<ClientIds>;
  close: () => Promise<void>;
};

/** Another process with a connection of its own. */
export type Writer = {
  claims: (canvas: string) => Promise<Claim>;
  /** Sends one batch after another without a pause. */
  commits: (batches: ReadonlyArray<Batch>) => Promise<ReadonlyArray<Answer>>;
  /**
   * Sends a batch, and is killed when its transaction is there. It throws when the process did not
   * die at this step, because the suite cannot see that from outside.
   */
  dies: (batch: Batch, step: Step) => Promise<void>;
};

type Log = Pick<Place, "canvas" | "log">;

/** Changes a store without the journal. */
export type Damage = {
  loses: (log: Log, position: number) => Promise<void>;
  gets: (log: Log, position: number, entry: Uint8Array) => Promise<void>;
};

/** Restores a canvas without the journal, which has no call for it yet (#41). */
export type Restoring = (canvas: string, history: string, backTo: number) => Promise<void>;

/** Lets time pass for the claim of one canvas. Less than 0 is a clock that somebody set back. */
export type Time = (canvas: string, ms: number) => Promise<void>;

/** Only `newStore` is needed. The tests that need one of the others are skipped without it. */
export type Adapter<Given extends Store> = {
  /** A new and empty store for each test. */
  newStore: () => Promise<Given>;
  secondProcess?: (store: Given) => Promise<Writer>;
  damage?: (store: Given) => Damage;
  time?: (store: Given) => Time;
  restore?: (store: Given) => Restoring;
};

export type Claimed = { journal: ClaimingJournal; batch: Batch };

export const bytes = (...content: Array<number>): Uint8Array => new Uint8Array(content);

let decisions = 0;

const newDecision = (): string => `decision ${(decisions += 1)}`;

export const isTaken = (answer: Promise<unknown>): Promise<boolean> =>
  answer.then(
    () => true,
    () => false,
  );

/** A canvas that this test owns, and its first batch, which is not stored yet. */
export async function claimed(journal: ClaimingJournal, canvas = "canvas"): Promise<Claimed> {
  const { history, fence, head } = await takes(journal, canvas);

  return {
    journal,
    batch: {
      ...{ canvas, log: "", history, fence, expectedHead: head },
      ...{ batchId: newDecision(), entries: [bytes(1), bytes(2)] },
    },
  };
}

const ownBatch = (claim: Claim, round: number, side: number, index: number): Batch => ({
  ...{ canvas: "canvas", log: "", history: claim.history, fence: claim.fence },
  ...{ expectedHead: claim.head + index, batchId: newDecision() },
  entries: [bytes(round, side, index)],
});

const inLog = (batch: Batch, log: string): Batch => ({
  ...{ ...batch, log, expectedHead: 0 },
  batchId: log === "" ? batch.batchId : newDecision(),
});

/** Reads on until the head, and says each entry in a word, such as `1: 7` for the byte 7 at 1. */
export async function whatTheOwnerReads(journal: Journal, from: Place, after = 0): Promise<string> {
  const words: Array<string> = [];
  let last = after;

  for (;;) {
    const reading = await journal.read(from, last).catch(() => "an error" as const);

    if (reading === "an error") {
      return reading;
    }

    switch (reading.tag) {
      case "starts_at":
        return `starts at ${reading.position}`;
      case "restored":
        return `restored to ${reading.history}`;
      case "other_fence":
        return `other fence ${reading.fence}`;
      case "entries":
        break;
    }

    for (const { position, entry } of reading.entries) {
      words.push(`${position}: ${entry.join()}`);
      last = position;
    }

    if (last >= reading.head) {
      return last > Math.max(after, reading.head)
        ? `${words.join("; ")}, beyond the head ${reading.head}`
        : words.join("; ");
    }

    if (reading.entries.length === 0) {
      return `nothing after ${last}, below the head ${reading.head}`;
    }
  }
}

/** The same for someone who does not own the canvas. */
export const whatItReads = (
  journal: Journal,
  { canvas, log, history }: Place,
  after = 0,
): Promise<string> => whatTheOwnerReads(journal, { canvas, log, history }, after);

const newEditId = (madeAt: number): EditId => ({
  madeAt,
  random: crypto.getRandomValues(new Uint8Array(16)),
});

const at = (position: number, id: EditId): EditId & Known => ({
  ...id,
  position,
  digest: Uint8Array.from({ length: 32 }, (_, index) => (position >> (8 * index)) % 256),
});

const sayPlaces = (edits: ReadonlyArray<Known | undefined>): string =>
  edits
    .map((edit) => {
      if (edit === undefined) {
        return "none";
      }

      const { digest } = at(edit.position, { madeAt: 0, random: bytes() });

      return edit.digest.join() === digest.join()
        ? `${edit.position}`
        : `${edit.position} with another digest`;
    })
    .join(", ");

function sayAnswer(answer: Answer): string {
  switch (answer.tag) {
    case "stored":
      return `stored up to ${answer.head}`;
    case "conflict":
      return `conflict at ${answer.head}`;
    case "known":
      return `known: ${sayPlaces(answer.edits)}`;
    default:
      return answer.tag;
  }
}

const whereTheOwnerFinds = (
  journal: Journal,
  from: Place,
  ids: ReadonlyArray<EditId>,
): Promise<string> =>
  journal.find(from, ids).then(
    (finding) => {
      switch (finding.tag) {
        case "restored":
          return `restored to ${finding.history}`;
        case "other_fence":
          return `other fence ${finding.fence}`;
        case "found":
          return sayPlaces(finding.edits);
      }
    },
    () => "an error",
  );

const whereItFinds = (
  journal: Journal,
  { canvas, log, history }: Place,
  ids: ReadonlyArray<EditId>,
): Promise<string> => whereTheOwnerFinds(journal, { canvas, log, history }, ids);

function whatItSays(answer: Answer | undefined, head: number): string {
  if (answer === undefined) {
    return "no answer";
  }

  return answer.tag === "stored" && answer.head !== head
    ? `stored with the head ${answer.head}, not ${head}`
    : answer.tag;
}

type Asked = Awaited<ReturnType<ClaimingJournal["claim"]>>;

const sayAsked = (asked: Asked, first: number): string =>
  asked.tag === "held"
    ? `held by ${asked.address || "nobody"} with ${asked.attempt || "nothing"}`
    : `claimed, ${asked.fence === first ? "the same fence" : asked.fence > first ? "a higher fence" : "a lower fence"}`;

function ownerOf(canvas: string, asked: Asked): Owner {
  if (asked.tag === "held") {
    throw new Error(`the canvas is held by "${asked.address}"`);
  }

  return { canvas, history: asked.history, fence: asked.fence };
}

const leftOf = (asked: Asked): number => (asked.tag === "held" ? asked.leftMs : 0);

const firstBatch = (owner: Owner): Batch => ({
  ...{ ...owner, log: "", expectedHead: 0, batchId: newDecision(), entries: [bytes(1), bytes(2)] },
});

const inOneLine = (start: number, entries: ReadonlyArray<Uint8Array>): string =>
  entries.map((entry, index) => `${start + index}: ${entry.join()}`).join("; ");

const eachEntryBytes = 210;

const pageCharge = (entries: ReadonlyArray<{ entry: Uint8Array }>): number =>
  entries.reduce((sum, { entry }) => sum + entry.length + eachEntryBytes, 0);

function testWith<Ability extends object>(
  name: string,
  ability: Ability | undefined,
  run: (ability: Ability) => Promise<void>,
): void {
  test(name, async ({ skip }: TestContext) => {
    if (ability === undefined) {
      skip("the adapter does not give what this test needs");
    } else {
      await run(ability);
    }
  });
}

const abilities = ["secondProcess", "damage", "time", "restore"] as const;

/** What every adapter must do. */
export function testJournal<Given extends Store>(adapter: Adapter<Given>): void {
  const missing = abilities.filter((each) => adapter[each] === undefined);

  if (missing.length > 0) {
    process.stderr.write(
      `testJournal skips what needs ${missing.join(", ")}.${missing.includes("secondProcess") ? " So nothing here shows that a save survives a crash." : ""}\n`,
    );
  }

  async function newStore(): Promise<Given> {
    const store = await adapter.newStore();

    onTestFinished(() => store.close());

    return store;
  }

  async function opened(): Promise<Claimed & { store: Given }> {
    const store = await newStore();

    return { ...(await claimed(await store.open("canvas"))), store };
  }

  test("a claim raises the fence and keeps the history", async () => {
    const { store, journal, batch } = await opened();

    expect(batch.expectedHead).toBe(0);
    await journal.commit(batch);

    const again = await takes(journal, "canvas");
    const other = await takes(await store.open("other"), "other");

    expect(again).toMatchObject({ history: batch.history, head: 2 });
    expect(again.fence).toBeGreaterThan(batch.fence);
    expect(other.head).toBe(0);
  });

  test("a batch is stored once, also when it is sent again", async () => {
    const { journal, batch } = await opened();

    expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
    expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
    expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2");
    expect(await whatItReads(journal, batch, 1)).toBe("2: 2");
    expect(await whatItReads(journal, batch, 2)).toBe("");
  });

  test("an old owner, another history and another head store nothing", async () => {
    const { store, journal, batch } = await opened();

    const next = (changed: Partial<Batch>): Batch => ({
      ...batch,
      ...{ batchId: newDecision(), expectedHead: 2, entries: [bytes(9)] },
      ...changed,
    });

    await journal.commit(batch);
    expect(await journal.commit(next({ expectedHead: 3 })), "a head that nobody stored").toEqual({
      tag: "conflict",
      head: 2,
    });
    expect(await journal.commit(next({ expectedHead: 0 })), "an older head").toEqual({
      tag: "conflict",
      head: 2,
    });

    const { fence } = await takes(journal, "canvas");

    expect(await journal.commit(next({})), "an old owner").toEqual({ tag: "fenced", fence });
    expect(await journal.commit(batch), "an old owner that sends its last batch again").toEqual({
      tag: "fenced",
      fence,
    });
    expect(
      await journal.commit(next({ fence, history: `not ${batch.history}` })),
      "another history",
    ).toEqual({ tag: "fenced", fence });
    expect(
      await (await store.open("nobody's")).commit(next({ canvas: "nobody's", expectedHead: 0 })),
      "a canvas that nobody claimed",
    ).toMatchObject({ tag: "fenced" });
    expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2");
  });

  test("a name that a database cannot keep is refused by every call", async () => {
    const { store, journal, batch } = await opened();
    const { canvas, history, fence, log } = batch;

    for (const [what, name] of [
      ["a zero", "a\0"],
      ["half of a pair", "a\ud800"],
      ["513 bytes", `${"é".repeat(256)}a`],
    ] as const) {
      const said: Array<boolean> = [];

      for (const wrong of [{ canvas: name }, { log: name }, { history: name }]) {
        const place = { canvas, log, history, ...wrong };

        said.push(await isTaken(journal.read(place, 0)), await isTaken(journal.find(place, [])));
        said.push(await isTaken(journal.commit({ ...batch, ...wrong })));
      }

      said.push(await isTaken(journal.commit({ ...batch, batchId: name })));
      said.push(await isTaken(journal.renew({ canvas: name, history, fence })));
      said.push(await isTaken(journal.renew({ canvas, history: name, fence })));

      for (const wrong of [{ canvas: name }, { history: name }]) {
        const owner = { canvas, history, fence, ...wrong };

        said.push(
          await isTaken(journal.extend([owner])),
          await isTaken(journal.giveBack(owner, true)),
        );
        said.push(await isTaken(journal.claim(owner.canvas, "a", "1", { tag: "again", owner })));
      }

      said.push(await isTaken(journal.claim(canvas, name, "1")));
      said.push(await isTaken(journal.claim(canvas, "a", name)));
      expect(`${said.filter(Boolean).length} of ${said.length} calls take it`, what).toBe(
        "0 of 20 calls take it",
      );
    }

    expect(await journal.commit(batch), "nothing was stored").toEqual({ tag: "stored", head: 2 });

    const letters = Array.from({ length: 127 }, (_, index) =>
      String.fromCodePoint(0x1_00_00 + ((index * index * 7919) % 0xf_00_00)),
    ).join("");

    const longest = [`${letters}🩸`, `${letters}🎨`];

    for (const [index, name] of longest.entries()) {
      const { batch: next } = await claimed(await store.open(name), name);
      const here = { ...next, log: name, batchId: name, edits: [at(1, newEditId(0))] };
      const theirs = await store.open(name);

      expect(await theirs.commit(here), `the longest name ${index}`).toEqual({
        ...{ tag: "stored", head: 2 },
      });
      expect(await theirs.commit(here), "the same batch again").toEqual({ tag: "stored", head: 2 });
      expect(await whatItReads(theirs, here)).toBe("1: 1; 2: 2");
    }
  });

  test("a strange name is a name, and each one stays its own", async () => {
    const { store, journal, batch } = await opened();

    const names = [
      ...["a", "A", "a ", " a", "a\n", "a/b", "a/", "../a", "a%", "a_", "a'", "\ufeffa"],
      ...[
        "\u00e9",
        "e\u0301",
        "\u212b",
        "\u00c5",
        "ı",
        "i",
        "ß",
        "ss",
        "漢字",
        "مرحبا",
        "שלום",
        "🩸",
      ],
    ];

    const refused: Array<string> = [];

    for (const name of names) {
      if (!(await isTaken((await store.open(name)).claim(name, "a", "1")))) {
        refused.push(name);
      }
    }

    expect(JSON.stringify(refused), "the names that it refuses").toBe("[]");

    const canvases = await Promise.all(
      names.map(async (name) => claimed(await store.open(name), name)),
    );

    for (const [index, name] of names.entries()) {
      const own = canvases[index];

      expect(
        own && (await own.journal.renew(own.batch)),
        `after a claim of each other name, ${JSON.stringify(name)} is`,
      ).toBe("held");
      await own?.journal.commit({ ...own.batch, batchId: name, entries: [bytes(index)] });
      await journal.commit({ ...inLog(batch, name), batchId: name, entries: [bytes(index)] });
    }

    for (const [index, name] of names.entries()) {
      const own = canvases[index];
      const what = JSON.stringify(name);

      expect(own && (await whatItReads(own.journal, own.batch)), `the canvas ${what}`).toBe(
        `1: ${index}`,
      );
      expect(await whatItReads(journal, inLog(batch, name)), `the log ${what}`).toBe(`1: ${index}`);
    }
  });

  test("only the newest owner of the present history holds its claim", async () => {
    const { store, journal, batch } = await opened();
    const { canvas, history, fence } = batch;
    const owner = { canvas, history, fence };

    expect(await journal.renew(owner), "the newest owner").toBe("held");
    expect(await journal.renew({ ...owner, history: `not ${history}` }), "another history").toBe(
      "lost",
    );
    expect(
      await (await store.open("nobody's")).renew({ ...owner, canvas: "nobody's" }),
      "a canvas that nobody owns",
    ).toBe("lost");

    const next = await takes(journal, canvas);

    expect(await journal.renew(owner), "an older owner").toBe("lost");
    expect(await journal.renew({ ...owner, fence: next.fence }), "the next owner").toBe("held");
    expect(
      await journal.renew({ ...owner, fence: next.fence + (next.fence - fence) }),
      "a fence that nobody has yet",
    ).toBe("lost");
  });

  test("an owner that has just stored a batch loses its claim as well", async () => {
    const { journal, batch } = await opened();

    await journal.commit(batch);
    expect(await journal.renew(batch), "after its batch").toBe("held");
    await takes(journal, "canvas");
    expect(await journal.renew(batch), "after the next claim").toBe("lost");
  });

  test("a question about a claim stores nothing", async () => {
    const { store, journal, batch } = await opened();
    const next = { ...batch, batchId: newDecision(), expectedHead: 2 };

    await journal.commit(batch);
    await journal.renew(batch);
    await journal.renew({ ...batch, history: `not ${batch.history}` });
    expect(await journal.commit(batch), "the last batch again").toEqual({ tag: "stored", head: 2 });
    expect(await journal.commit(next), "the next batch").toEqual({ tag: "stored", head: 4 });
    expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2; 3: 1; 4: 2");

    const nobodys = { ...batch, canvas: "nobody's" };
    const unowned = await store.open(nobodys.canvas);

    const before = `it reads "${await whatItReads(unowned, nobodys)}"`;

    await unowned.renew(nobodys);
    expect(`it reads "${await whatItReads(unowned, nobodys)}"`, "a canvas that nobody owns").toBe(
      before,
    );
  });

  test("two canvases in one store never touch each other", async () => {
    const store = await newStore();
    const ours = await claimed(await store.open("ours"), "ours");
    const theirs = await claimed(await store.open("theirs"), "theirs");

    expect(await ours.journal.commit(ours.batch), "after someone claimed another canvas").toEqual({
      tag: "stored",
      head: 2,
    });
    expect(
      await theirs.journal.commit({ ...theirs.batch, entries: [bytes(7)] }),
      "after a commit to another canvas",
    ).toEqual({ tag: "stored", head: 1 });
    expect(await whatItReads(ours.journal, ours.batch)).toBe("1: 1; 2: 2");
    expect(await whatItReads(theirs.journal, theirs.batch)).toBe("1: 7");
  });

  test("each log of a canvas has a head and a last batch of its own", async () => {
    const { journal, batch } = await opened();
    const [mine, other] = [inLog(batch, "mine"), inLog(batch, "other")];

    await journal.commit(batch);
    expect(
      await journal.commit({ ...mine, entries: [bytes(7), bytes(8), bytes(9)] }),
      "the first batch of an artifact",
    ).toEqual({ tag: "stored", head: 3 });
    expect(await journal.commit(batch), "the canvas again").toEqual({ tag: "stored", head: 2 });
    expect(await journal.commit(mine), "the artifact again").toEqual({ tag: "stored", head: 3 });
    expect(await journal.commit(other), "a second artifact").toEqual({ tag: "stored", head: 2 });
    expect(
      await journal.commit({ ...mine, batchId: newDecision(), expectedHead: 2 }),
      "the head of another log",
    ).toEqual({ tag: "conflict", head: 3 });
    expect(
      await Promise.all([batch, mine, other].map((from) => whatItReads(journal, from))),
    ).toEqual(["1: 1; 2: 2", "1: 7; 2: 8; 3: 9", "1: 1; 2: 2"]);
    expect((await takes(journal, "canvas")).head, "a claim names the head of the canvas").toBe(2);
  });

  test("an artifact may have a log before the canvas has an entry", async () => {
    const { journal, batch } = await opened();

    await journal.commit(inLog(batch, "artifact"));
    expect((await takes(journal, "canvas")).head).toBe(0);
    expect(`it reads "${await whatItReads(journal, batch)}"`).toBe('it reads ""');
  });

  test("an old owner and another history store nothing in any log", async () => {
    const { journal, batch } = await opened();
    const artifact = inLog(batch, "artifact");

    await journal.commit(artifact);

    const { fence } = await takes(journal, "canvas");
    const next = { ...artifact, batchId: newDecision(), expectedHead: 2 };

    expect(await journal.commit(next), "an old owner").toEqual({ tag: "fenced", fence });
    expect(await journal.commit(inLog(batch, "new")), "an old owner, a new log").toEqual({
      tag: "fenced",
      fence,
    });
    expect(
      await journal.commit({ ...next, fence, history: `not ${batch.history}` }),
      "another history",
    ).toEqual({ tag: "fenced", fence });
    expect(await whatItReads(journal, artifact)).toBe("1: 1; 2: 2");
    expect(`it reads "${await whatItReads(journal, inLog(batch, "new"))}"`).toBe('it reads ""');
  });

  test("a log that does not exist is empty, but only for the present history and owner", async () => {
    const { journal, batch } = await opened();
    const nowhere = inLog(batch, "nowhere");
    const { canvas, log, history, fence } = nowhere;

    await journal.commit(batch);
    expect(await journal.read({ canvas, log, history, fence }, 0)).toEqual({
      ...{ tag: "entries", head: 0, entries: [] },
    });
    expect(await whatItReads(journal, { ...nowhere, history: `not ${history}` })).toBe(
      `restored to ${history}`,
    );

    const next = await takes(journal, canvas);

    expect(await whatTheOwnerReads(journal, nowhere)).toBe(`other fence ${next.fence}`);
  });

  test("every read names the head of its log", async () => {
    const { journal, batch } = await opened();
    const artifact = inLog(batch, "artifact");

    await journal.commit(batch);
    await journal.commit({ ...artifact, entries: [bytes(7), bytes(8), bytes(9)] });

    const headAfter = async (from: Place, after: number) => {
      const reading = await journal.read(from, after);

      return reading.tag === "entries" ? reading.head : reading.tag;
    };

    for (const [from, head] of [
      [batch, 2],
      [artifact, 3],
    ] as const) {
      for (const after of [0, 1, head, head + 5]) {
        expect(await headAfter(from, after), `"${from.log}" after ${after}`).toBe(head);
      }
    }
  });

  test("an owner with another fence reads and finds nothing, and the history counts first", async () => {
    const { journal, batch } = await opened();
    const id = newEditId(0);

    await journal.commit({ ...batch, edits: [at(1, id)] });

    const { fence } = await takes(journal, "canvas");
    const newest = { ...batch, fence };
    const later = { ...batch, fence: fence + (fence - batch.fence) };

    const says = async (from: Place) =>
      `${await whatTheOwnerReads(journal, from)}, and ${await whereTheOwnerFinds(journal, from, [id])}`;

    expect(await says(newest), "the owner").toBe("1: 1; 2: 2, and 1");
    expect(await says(batch), "the owner before").toBe(
      `other fence ${fence}, and other fence ${fence}`,
    );
    expect(await says(later), "a fence that this database does not know yet").toBe(
      `other fence ${fence}, and other fence ${fence}`,
    );
    expect(await says({ ...batch, history: `not ${batch.history}` }), "another history too").toBe(
      `restored to ${batch.history}, and restored to ${batch.history}`,
    );
    expect(await whatItReads(journal, batch), "someone who owns nothing").toBe("1: 1; 2: 2");
  });

  test("an edit is found by both its position and its random bytes", async () => {
    const { journal, batch } = await opened();
    const [first, second] = [newEditId(0), newEditId(0)];
    const third = { ...first, madeAt: 1 };
    const edits = [first, second, third].map((id, index) => at(index + 1, id));

    await journal.commit({ ...batch, entries: [bytes(1), bytes(2), bytes(3)], edits });

    const find = (...ids: ReadonlyArray<EditId>) => whereItFinds(journal, batch, ids);

    expect(await find(second, first, third), "in the order of the question").toBe("2, 1, 3");
    expect(await find({ ...second, madeAt: 1 }), "the bytes of another edit").toBe("none");
    expect(await find(newEditId(0)), "the position of another edit").toBe("none");
    expect(await find(newEditId(0), first, newEditId(1)), "between others").toBe("none, 1, none");
    expect(await find(second, second), "the same edit twice").toBe("2, 2");
    expect(await find(), "no edit").toBe("");
  });

  test("an entry that is not an edit is not found, and the ones beside it are", async () => {
    const { journal, batch } = await opened();
    const id = newEditId(0);

    await journal.commit({ ...batch, edits: [at(2, id)] });
    expect(await whereItFinds(journal, batch, [id, newEditId(0)])).toBe("2, none");
    expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2");
  });

  test("an edit that is alone in its batch is found", async () => {
    const { journal, batch } = await opened();
    const id = newEditId(0);

    await journal.commit({ ...batch, entries: [bytes(1)], edits: [at(1, id)] });
    expect(await whereItFinds(journal, batch, [id])).toBe("1");
  });

  test("only a batch that is stored leaves edits, and a new owner finds them", async () => {
    const { journal, batch } = await opened();
    const [stored, late, old] = [newEditId(0), newEditId(2), newEditId(2)];
    const first = { ...batch, edits: [at(1, stored)] };

    const next = (id: EditId, changed: Partial<Batch>): Batch => ({
      ...batch,
      ...{ batchId: newDecision(), expectedHead: 2, edits: [at(3, id)] },
      ...changed,
    });

    await journal.commit(first);
    expect(await journal.commit(first), "the same batch again").toEqual({ tag: "stored", head: 2 });
    expect(await journal.commit(next(late, { expectedHead: 3 })), "another head").toMatchObject({
      tag: "conflict",
    });
    await takes(journal, "canvas");
    expect(await journal.commit(next(old, {})), "an old owner").toMatchObject({ tag: "fenced" });
    expect(await whereItFinds(journal, batch, [stored, late, old])).toBe("1, none, none");
  });

  test("an edit that the log has is never stored again", async () => {
    const { journal, batch } = await opened();
    const id = newEditId(0);
    const again = { ...batch, batchId: newDecision(), expectedHead: 2, edits: [at(3, id)] };

    await journal.commit({ ...batch, edits: [at(1, id)] });

    expect(sayAnswer(await journal.commit(again))).toBe("known: 1");
    expect(await whatItReads(journal, batch), "nothing of that batch").toBe("1: 1; 2: 2");
    expect(await whereItFinds(journal, batch, [id])).toBe("1");
    expect(await journal.commit({ ...again, edits: [] }), "the next batch").toEqual({
      tag: "stored",
      head: 4,
    });

    const twin = newEditId(4);

    const twice = await journal.commit({
      ...{ ...batch, batchId: newDecision(), expectedHead: 4 },
      edits: [at(5, twin), at(6, twin)],
    });

    expect(sayAnswer(twice), "twice in one batch").toBe("known: none, none");
    expect(await whereItFinds(journal, batch, [twin])).toBe("none");
    expect(await whatItReads(journal, batch), "nothing of that batch").toBe(
      "1: 1; 2: 2; 3: 1; 4: 2",
    );
    expect(
      await journal.commit({ ...batch, batchId: newDecision(), expectedHead: 4 }),
      "the batch after it",
    ).toEqual({ tag: "stored", head: 6 });
  });

  test("a batch with an edit that the log has names each edit that it knows", async () => {
    const { journal, batch } = await opened();
    const [saved, ...others] = [newEditId(0), newEditId(0), newEditId(0)];

    const next: Batch = {
      ...{ ...batch, batchId: newDecision(), expectedHead: 2 },
      entries: [bytes(3), bytes(4), bytes(5)],
      edits: [others[0], saved, others[1]].map((id, index) => at(index + 3, id ?? newEditId(9))),
    };

    await journal.commit({ ...batch, edits: [at(2, saved ?? newEditId(9))] });
    expect(sayAnswer(await journal.commit(next)), "the second of three").toBe(
      "known: none, 2, none",
    );
    expect(await whatItReads(journal, batch), "the log").toBe("1: 1; 2: 2");
    expect(await whereItFinds(journal, batch, others), "the other two").toBe("none, none");

    const last = await journal.commit({ ...batch, edits: [at(2, saved ?? newEditId(9))] });

    expect(sayAnswer(last), "the last stored batch again").toBe("stored up to 2");
    expect(sayAnswer(await journal.commit({ ...next, expectedHead: 1 })), "an old head").toBe(
      "conflict at 2",
    );
    expect(sayAnswer(await journal.commit({ ...next, history: "old" })), "an old history").toBe(
      "fenced",
    );
    await takes(journal, batch.canvas);
    expect(sayAnswer(await journal.commit(next)), "an old fence").toBe("fenced");
  });

  test("the same edit on two canvases is two edits", async () => {
    const store = await newStore();
    const ours = await claimed(await store.open("ours"), "ours");
    const theirs = await claimed(await store.open("theirs"), "theirs");
    const [both, onlyOurs] = [newEditId(0), newEditId(0)];

    expect(
      await ours.journal.commit({ ...ours.batch, edits: [at(1, onlyOurs), at(2, both)] }),
    ).toEqual({ tag: "stored", head: 2 });
    expect(await whereItFinds(theirs.journal, theirs.batch, [both]), "before their own").toBe(
      "none",
    );
    expect(await theirs.journal.commit({ ...theirs.batch, edits: [at(1, both)] })).toEqual({
      tag: "stored",
      head: 2,
    });
    expect(await whereItFinds(theirs.journal, theirs.batch, [both, onlyOurs])).toBe("1, none");
    expect(await whereItFinds(ours.journal, ours.batch, [both, onlyOurs])).toBe("2, 1");
  });

  test("the same edit in two logs is two edits", async () => {
    const { journal, batch } = await opened();
    const artifact = inLog(batch, "artifact");
    const [both, onlyOurs] = [newEditId(0), newEditId(0)];

    await journal.commit({ ...batch, edits: [at(1, onlyOurs), at(2, both)] });
    expect(await whereItFinds(journal, artifact, [both]), "before its own").toBe("none");
    expect(await journal.commit({ ...artifact, edits: [at(1, both)] })).toEqual({
      tag: "stored",
      head: 2,
    });
    expect(await whereItFinds(journal, artifact, [both, onlyOurs])).toBe("1, none");
    expect(await whereItFinds(journal, batch, [both, onlyOurs])).toBe("2, 1");
  });

  test("a save of an artifact is found after many others, also when all are made at 0", async () => {
    const { journal, batch } = await opened();
    const ids = Array.from({ length: 200 }, () => newEditId(0));

    for (const log of ["artifact", ""]) {
      const { fence } = await takes(journal, "canvas");

      for (const [index, id] of ids.entries()) {
        await journal.commit({
          ...{ ...inLog(batch, log), fence, batchId: newDecision(), expectedHead: index },
          ...{ entries: [bytes(index)], edits: [at(index + 1, id)] },
        });
      }
    }

    for (const log of ["artifact", ""]) {
      const places = (await whereItFinds(journal, { ...batch, log }, ids)).split(", ");
      const wrong = ids.filter((_, index) => places[index] !== `${index + 1}`);

      expect(`${wrong.length} are not found`, `the log "${log}"`).toBe("0 are not found");
    }
  });

  test("a question with another history finds nothing, and names the present one", async () => {
    const { store, journal, batch } = await opened();
    const id = newEditId(0);

    await journal.commit({ ...batch, edits: [at(1, id)] });

    for (const ids of [[id], []]) {
      expect(await whereItFinds(journal, { ...batch, history: `not ${batch.history}` }, ids)).toBe(
        `restored to ${batch.history}`,
      );
    }

    const nobodys = await store.open("nobody's");

    expect(
      await whereItFinds(nobodys, { ...batch, canvas: "nobody's" }, [id]),
      "a canvas that nobody claimed",
    ).toBe("an error");

    const next = await claimed(nobodys, "nobody's");

    expect(
      await nobodys.commit({ ...next.batch, edits: [at(1, id)] }),
      "the store goes on after the error",
    ).toEqual({ tag: "stored", head: 2 });
    expect(await whereItFinds(nobodys, next.batch, [id])).toBe("1");
  });

  test("thousands of edits are found with one question", async () => {
    const { journal, batch } = await opened();
    const [batches, size] = [13, 256];
    const ids = Array.from({ length: batches * size }, (_, index) => newEditId(index >> 1));

    for (let head = 0; head < ids.length; head += size) {
      const edits = ids.slice(head, head + size).map((id, index) => at(head + index + 1, id));

      await journal.commit({
        ...{ ...batch, batchId: newDecision(), expectedHead: head, edits },
        entries: edits.map(({ position }) => bytes(position % 256)),
      });
    }

    const found = (await whereItFinds(journal, batch, ids.toReversed())).split(", ").toReversed();
    const wrong = found.find((place, index) => place !== `${index + 1}`);

    expect(`${found.length} edits, wrong: ${wrong ?? "no edit"}`).toBe(
      `${ids.length} edits, wrong: no edit`,
    );
  });

  test("a long log is read whole, from any position", async () => {
    const { journal, batch } = await opened();
    const count = 10_001;
    const log = Array.from({ length: count }, (_, index) => bytes(index % 256, index >> 8));
    const words = log.map((entry, index) => `${index + 1}: ${entry.join()}`);

    for (let head = 0; head < count; head += 256) {
      const entries = log.slice(head, head + 256);

      expect(
        await journal.commit({ ...batch, batchId: newDecision(), expectedHead: head, entries }),
        `the batch after ${head}`,
      ).toEqual({ tag: "stored", head: head + entries.length });
    }

    for (const after of [0, 1, count - 1, count]) {
      const text = await whatItReads(journal, batch, after);
      const seen = text === "" ? [] : text.split("; ");
      const wrong = seen.find((word, index) => word !== words[after + index]);

      expect(`${seen.length} entries, wrong: ${wrong ?? "none"}`, `after ${after}`).toBe(
        `${count - after} entries, wrong: none`,
      );
    }
  });

  test("a log of many large entries is read whole, in as many parts as the journal gives", async () => {
    const { journal, batch } = await opened();
    const megabytes = [8, 1, 3, 3, 3, 1].map((size) => size * 1024 * 1024);

    for (const [head, size] of megabytes.entries()) {
      await journal.commit({
        ...{ ...batch, batchId: newDecision(), expectedHead: head },
        entries: [new Uint8Array(size).fill(head + 1)],
      });
    }

    const seen: Array<string> = [];
    let head = Infinity;

    while (seen.length < head) {
      const reading = await journal.read(batch, seen.length);

      if (reading.tag !== "entries" || reading.entries.length === 0) {
        break;
      }

      head = reading.head;

      for (const { position, entry } of reading.entries) {
        const isWhole =
          entry.length === megabytes[position - 1] && entry.every((byte) => byte === position);

        seen.push(isWhole ? `${position}` : `a damaged ${position}`);
      }
    }

    expect(seen.join()).toBe("1,2,3,4,5,6");
  });

  test("the largest entry of the schema is stored and read whole", async () => {
    const { journal, batch } = await opened();
    const largest = Uint8Array.from({ length: maxBytes.entry }, (_, index) => index % 251);

    expect(await journal.commit({ ...batch, entries: [largest] })).toEqual({
      tag: "stored",
      head: 1,
    });

    const reading = await journal.read(batch, 0);
    const [row] = reading.tag === "entries" ? reading.entries : [];
    const wrong = largest.findIndex((byte, index) => row?.entry[index] !== byte);

    expect({ length: row?.entry.length, wrong }).toEqual({ length: largest.length, wrong: -1 });
  });

  test("a new owner that sends the last batch again hears that it is stored", async () => {
    const { journal, batch } = await opened();

    expect(await journal.commit(batch), "the first try").toEqual({ tag: "stored", head: 2 });

    const { fence } = await takes(journal, "canvas");

    expect(await journal.commit({ ...batch, fence })).toEqual({ tag: "stored", head: 2 });
    expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2");
  });

  test("a read with another history names the present one", async () => {
    const { journal, batch } = await opened();

    await journal.commit(batch);
    expect(await whatItReads(journal, { ...batch, history: `not ${batch.history}` })).toBe(
      `restored to ${batch.history}`,
    );
  });

  test("a read beyond the head answers with nothing", async () => {
    const { journal, batch } = await opened();

    await journal.commit(batch);
    expect(`it reads "${await whatItReads(journal, batch, 3)}"`).toBe('it reads ""');
  });

  test("a canvas that nobody claimed does not read as empty", async () => {
    const journal = await (await newStore()).open("nobody's");

    for (const log of ["", "artifact"]) {
      const from = { canvas: "nobody's", log, history: "any" };

      expect(`it reads "${await whatItReads(journal, from)}"`).toBe('it reads "an error"');
    }
  });

  testWith(
    "two processes that write to two canvases of one store never fail",
    adapter.secondProcess,
    async (secondProcess) => {
      const store = await newStore();

      const sides = await Promise.all(
        ["ours", "theirs"].map(async (canvas) => {
          const journal = await store.open(canvas);
          const { batch } = await claimed(journal, canvas);

          const batches = Array.from({ length: 300 }, (_, index) => ({
            ...{ ...batch, batchId: newDecision(), expectedHead: index },
            entries: [bytes(index % 256, index >> 8)],
          }));

          return { journal, batch, batches, writer: await secondProcess(store) };
        }),
      );

      const answers = await Promise.all(
        sides.map(({ writer, batches }) => writer.commits(batches)),
      );

      const wrong = sides
        .flatMap(({ batches }, side) =>
          batches.map((_, index) => whatItSays(answers[side]?.[index], index + 1)),
        )
        .find((word) => word !== "stored");

      expect(wrong ?? "every batch is stored").toBe("every batch is stored");
      expect(answers.map(({ length }) => length)).toEqual(
        sides.map(({ batches }) => batches.length),
      );

      for (const { journal, batch, batches } of sides) {
        expect(await whatItReads(journal, batch), batch.canvas).toBe(
          inOneLine(
            1,
            batches.flatMap(({ entries }) => entries),
          ),
        );
      }
    },
  );

  testWith(
    "a log that another process writes is whole at each moment",
    adapter.secondProcess,
    async (secondProcess) => {
      const { store, journal, batch } = await opened();
      const writer = await secondProcess(store);

      const batches = Array.from({ length: 300 }, (_, index) => ({
        ...{ ...batch, batchId: newDecision(), expectedHead: index },
        entries: [bytes(index % 256, index >> 8)],
      }));

      const whole = batches.flatMap(({ entries }) => entries);
      const wrong: Array<string> = [];
      let isWriting = true;
      let longest = 0;

      const reading = (async () => {
        while (isWriting && wrong.length === 0) {
          const log = await whatItReads(journal, batch);
          const length = log === "" ? 0 : log.split("; ").length;

          if (length < longest || log !== inOneLine(1, whole.slice(0, length))) {
            wrong.push(log);
          }

          longest = length;
          await new Promise((resolve) => {
            setTimeout(resolve);
          });
        }
      })();

      await writer.commits(batches).finally(() => {
        isWriting = false;
      });
      await reading;
      expect(wrong.at(0) ?? "whole each time").toBe("whole each time");
      expect(await whatItReads(journal, batch)).toBe(inOneLine(1, whole));
    },
  );

  testWith(
    "a question is answered from one moment, also while another process stores edits",
    adapter.secondProcess,
    async (secondProcess) => {
      const { store, journal, batch } = await opened();
      const writer = await secondProcess(store);
      const ids = Array.from({ length: 300 }, (_, index) => newEditId(index));

      const batches = ids.map((id, index) => ({
        ...{ ...batch, batchId: newDecision(), expectedHead: index },
        ...{ entries: [bytes(index % 256)], edits: [at(index + 1, id)] },
      }));

      const wrong: Array<string> = [];
      let isWriting = true;

      const asking = (async () => {
        while (isWriting && wrong.length === 0) {
          const finding = await journal.find(batch, ids);
          const head = finding.tag === "found" ? finding.head : 0;
          const places = finding.tag === "found" ? finding.edits.map((edit) => edit?.position) : [];

          if (places.some((place, index) => place !== (index < head ? index + 1 : undefined))) {
            wrong.push("another edit than the head says");
          }

          await new Promise((resolve) => {
            setTimeout(resolve);
          });
        }
      })();

      await writer.commits(batches).finally(() => {
        isWriting = false;
      });
      await asking;
      expect(wrong.at(0) ?? "each edit up to the head, and no other").toBe(
        "each edit up to the head, and no other",
      );
      expect(await whereItFinds(journal, batch, ids)).toBe(
        ids.map((_, index) => index + 1).join(", "),
      );
    },
  );

  testWith(
    "an owner hears of a claim in another process, and never holds its own again",
    adapter.secondProcess,
    async (secondProcess) => {
      const { store, journal, batch } = await opened();
      const writer = await secondProcess(store);

      await journal.commit(batch);

      const answers = [await journal.renew(batch)];
      let isAsking = true;

      const asking = (async () => {
        while (isAsking) {
          answers.push(await journal.renew(batch));
          await new Promise((resolve) => {
            setTimeout(resolve);
          });
        }
      })();

      const { fence } = await writer.claims("canvas").finally(() => {
        isAsking = false;
      });

      await asking;
      answers.push(await journal.renew(batch));

      const inTurn = answers.filter((answer, index) => answer !== answers[index - 1]);

      expect(inTurn.join(", then ")).toBe("held, then lost");
      expect(await journal.renew({ ...batch, fence }), "the owner in the other process").toBe(
        "held",
      );
    },
  );

  testWith(
    "two processes that fight for a canvas store only what each of them stored as its owner",
    adapter.secondProcess,
    async (secondProcess) => {
      const store = await newStore();
      const journal = await store.open("canvas");
      const writer = await secondProcess(store);
      const stored: Array<Uint8Array> = [];

      for (let round = 0; round < 30; round += 1) {
        const ours = await takes(journal, "canvas");

        expect(ours.head, `round ${round}, the head of our claim`).toBe(stored.length);

        const writing = (async () => {
          for (let index = 0; ; index += 1) {
            const batch = ownBatch(ours, round, 0, index);
            const answer = await journal.commit(batch);

            if (answer.tag !== "stored") {
              return answer;
            }

            stored.push(...batch.entries);
            await new Promise((resolve) => {
              setTimeout(resolve);
            });
          }
        })();

        const theirs = await writer.claims("canvas");

        const batches = Array.from({ length: 5 }, (_, index) => ownBatch(theirs, round, 1, index));
        const answers = await writer.commits(batches);

        expect(await writing, `round ${round}, our last answer`).toEqual({
          tag: "fenced",
          fence: theirs.fence,
        });
        expect(theirs.head, `round ${round}, the head of their claim`).toBe(stored.length);
        expect(answers, `round ${round}, their answers`).toEqual(
          batches.map((_, index) => ({ tag: "stored", head: theirs.head + index + 1 })),
        );
        stored.push(...batches.flatMap(({ entries }) => entries));
      }

      const { history } = await takes(journal, "canvas");

      expect(await whatItReads(journal, { canvas: "canvas", log: "", history })).toBe(
        inOneLine(1, stored),
      );
    },
  );

  for (const step of steps) {
    testWith(
      `a process that is killed ${step} leaves a whole batch or none`,
      adapter.secondProcess,
      async (secondProcess) => {
        const isStored = step === "after the commit";

        for (const name of ["", "artifact"]) {
          const { store, journal, ...claim } = await opened();
          const batch = inLog(claim.batch, name);
          const next = { ...batch, batchId: newDecision(), expectedHead: 2 };

          await journal.commit(batch);
          await (await secondProcess(store)).dies(next, step);

          const { fence, head } = await takes(journal, "canvas");
          const log = await whatItReads(journal, batch);
          const stored = isStored ? 4 : 2;

          expect({ head, log }, `the log "${name}"`).toEqual({
            head: name === "" ? stored : 0,
            log: isStored ? "1: 1; 2: 2; 3: 1; 4: 2" : "1: 1; 2: 2",
          });
          expect(await journal.commit({ ...next, fence }), "the same batch again").toEqual({
            tag: "stored",
            head: 4,
          });
          expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2; 3: 1; 4: 2");
        }
      },
    );

    testWith(
      `a process that is killed ${step} leaves both an entry and what finds it, or neither`,
      adapter.secondProcess,
      async (secondProcess) => {
        const { store, journal, batch } = await opened();
        const ids = [newEditId(0), newEditId(0)];
        const edits = ids.map((id, index) => at(index + 1, id));

        await (await secondProcess(store)).dies({ ...batch, edits }, step);

        const log = await whatItReads(journal, batch);

        expect(`${log} and ${await whereItFinds(journal, batch, ids)}`).toBe(
          step === "after the commit" ? "1: 1; 2: 2 and 1, 2" : " and none, none",
        );
      },
    );
  }

  testWith(
    "a log with a hole is never read as if it were whole",
    adapter.damage,
    async (damage) => {
      const store = await newStore();

      for (const { lost, answer } of [
        { lost: 4, answer: "an error" },
        { lost: 2, answer: "an error" },
        { lost: 1, answer: "starts at 2" },
      ]) {
        const canvas = `without ${lost}`;
        const { journal, batch } = await claimed(await store.open(canvas), canvas);

        await journal.commit({ ...batch, entries: [bytes(1), bytes(2), bytes(3), bytes(4)] });
        await damage(store).loses(batch, lost);
        expect(await whatItReads(journal, batch), canvas).toBe(answer);
      }
    },
  );

  testWith(
    "a log is read on from any position, also when its beginning or its end is gone",
    adapter.damage,
    async (damage) => {
      const { store, journal, batch } = await opened();
      const { loses, gets } = damage(store);

      const readsAfter = async (...places: ReadonlyArray<number>) =>
        (await Promise.all(places.map((after) => whatItReads(journal, batch, after)))).join(" | ");

      await journal.commit({ ...batch, entries: [1, 2, 3, 4, 5].map((byte) => bytes(byte)) });
      await loses(batch, 3);
      expect(await readsAfter(2, 3), "a hole").toBe("an error | 4: 4; 5: 5");
      await loses(batch, 1);
      await loses(batch, 2);
      expect(await readsAfter(0, 2, 3), "a later beginning").toBe(
        "starts at 4 | starts at 4 | 4: 4; 5: 5",
      );
      await loses(batch, 5);
      expect(await readsAfter(3, 4), "an earlier end").toBe("an error | an error");
      await loses(batch, 4);
      expect(await readsAfter(0, 4), "no entry at all").toBe("an error | an error");
      await gets(batch, 5, bytes(5));
      expect(await readsAfter(0, 4), "only the last entry").toBe("starts at 5 | 5: 5");
      await loses(batch, 5);
      await gets(batch, 9, bytes(9));
      expect(await readsAfter(0), "only an entry beyond the head").toBe("an error");
    },
  );

  testWith("a question names the position where the log begins", adapter.damage, async (damage) => {
    const { store, journal, batch } = await opened();
    const { loses } = damage(store);
    const [first, never] = [newEditId(0), newEditId(0)];

    const startOf = async (log: string): Promise<string> => {
      const finding = await journal.find({ ...batch, log }, [first, never]);

      return finding.tag === "found"
        ? `${finding.start} to ${finding.head}, ${finding.edits.map((edit) => edit?.position ?? "none").join(", ")}`
        : finding.tag;
    };

    expect(await startOf(""), "an empty log").toBe("1 to 0, none, none");
    await journal.commit({ ...batch, edits: [at(1, first)] });
    expect(await startOf(""), "a whole log").toBe("1 to 2, 1, none");
    await loses(batch, 1);
    expect(await startOf(""), "a later beginning").toBe("2 to 2, 1, none");
    await loses(batch, 2);
    expect(await startOf(""), "no entry is left").toBe("3 to 2, 1, none");
    expect(await startOf("artifact"), "another log").toBe("1 to 0, none, none");
  });

  testWith(
    "a restored canvas names every history that it had before",
    adapter.restore,
    async (restore) => {
      const { store, journal, batch } = await opened();
      const others = await claimed(await store.open("other"), "other");
      const { history: first, canvas } = batch;

      expect(
        (await takes(others.journal, "other")).earlier,
        "a canvas that nobody restored",
      ).toEqual([]);

      const whatItNames = async (history: string): Promise<string> => {
        const from = { canvas, log: "", history };
        const answers = [await journal.read(from, 0), await journal.find(from, [])];

        return answers
          .map((answer) =>
            answer.tag === "restored"
              ? `${answer.history} after ${answer.earlier.join(" and ") || "nothing"}`
              : answer.tag,
          )
          .join(", ");
      };

      await journal.commit(batch);
      expect(await whatItNames("newer"), "a reader that knows more than this copy").toBe(
        `${first} after nothing, ${first} after nothing`,
      );
      await restore(store)(canvas, "second", 2);
      expect(await whatItNames(first)).toBe(`second after ${first}, second after ${first}`);
      await restore(store)(canvas, "third", 1);

      const both = `third after ${first} and second`;

      expect(await whatItNames(first), "two restores later").toBe(`${both}, ${both}`);
      expect(await whatItNames("second"), "one restore later").toBe(`${both}, ${both}`);
      expect(await whatItNames("third"), "the present one").toBe("entries, found");
      expect(await takes(journal, canvas), "a claim keeps them").toMatchObject({
        history: "third",
        earlier: [
          { history: first, backTo: 2 },
          { history: "second", backTo: 1 },
        ],
      });
      expect(await whatItNames(first), "after a claim").toBe(`${both}, ${both}`);
      expect(await whatItReads(others.journal, others.batch), "another canvas").toBe("");
    },
  );

  testWith("an edit is found, also when its entry is gone", adapter.damage, async (damage) => {
    const { store, journal, batch } = await opened();
    const ids = [newEditId(0), newEditId(0)];

    for (const log of ["", "artifact"]) {
      const here = inLog(batch, log);

      await journal.commit({ ...here, edits: ids.map((id, index) => at(index + 1, id)) });
      await damage(store).loses(here, 1);
      expect(await whereItFinds(journal, here, ids), `the log "${log}"`).toBe("1, 2");
    }
  });

  testWith("a position that is taken is never written again", adapter.damage, async (damage) => {
    const { store, journal, batch } = await opened();
    const { loses, gets } = damage(store);

    await gets(batch, 2, bytes(9));

    const { tag } = await journal.commit(batch);

    expect(tag === "stored" ? `stored: ${await whatItReads(journal, batch)}` : "not stored").toBe(
      "not stored",
    );
    await loses(batch, 2);
    expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
    expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2");
  });

  async function owned() {
    const store = await newStore();
    const journal = await store.open("canvas");
    const owner = ownerOf("canvas", await journal.claim("canvas", "a", "a 1"));

    const ask = async (...question: [address: string, attempt: string, why?: Why]) =>
      sayAsked(await journal.claim("canvas", ...question), owner.fence);

    return { store, journal, owner, ask };
  }

  test("a canvas that somebody owns is held, and the question changes nothing", async () => {
    const { journal, owner, ask } = await owned();
    const first = leftOf(await journal.claim("canvas", "b", "b 1"));

    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });

    const second = leftOf(await journal.claim("canvas", "b", "b 2"));

    expect(first).toBeLessThanOrEqual(claimMs);
    expect(second, "it counts milliseconds").toBeLessThanOrEqual(first - 150);
    expect(second).toBeGreaterThan(0);
    expect(await ask("a", "a 2"), "the same address").toBe("held by a with a 1");
    expect(await journal.renew(owner)).toBe("held");
    expect(await journal.commit(firstBatch(owner))).toEqual({ tag: "stored", head: 2 });
  });

  test("of many servers that ask together, one gets the canvas", async () => {
    const store = await newStore();
    const journal = await store.open("canvas");

    const asked = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        journal.claim("canvas", `server ${index}`, `attempt ${index}`),
      ),
    );

    const winners = asked.flatMap((each, index) => (each.tag === "claimed" ? [index] : []));

    expect(winners).toHaveLength(1);
    expect(new Set(asked.flatMap((each) => (each.tag === "held" ? [each.address] : [])))).toEqual(
      new Set([`server ${winners[0]}`]),
    );
  });

  test("an attempt gets its own claim again, and nothing after it was given back", async () => {
    const { journal, owner, ask } = await owned();

    expect(await ask("a", "a 1"), "no answer came").toBe("claimed, the same fence");
    await journal.giveBack(owner, true);
    expect(await journal.claim("canvas", "a", "a 1"), "a late copy").toEqual({
      ...{ tag: "held", address: "", attempt: "", leftMs: 0 },
    });
    expect(await journal.commit(firstBatch(owner)), "a late batch").toMatchObject({
      tag: "fenced",
    });
    expect(await journal.extend([owner]), "a late timer").toEqual(["lost"]);
    expect(await ask("b", "b 1"), "the next server").toBe("claimed, a higher fence");
    await journal.giveBack(owner, true);
    expect(await ask("c", "c 1"), "a late copy of giving back").toBe("held by b with b 1");
  });

  test("a claim says whether nobody had the canvas right before it", async () => {
    const journal = await (await newStore()).open("canvas");

    const wasFree = async (...question: Parameters<ClaimingJournal["claim"]>) => {
      const asked = await journal.claim(...question);

      return { owner: ownerOf("canvas", asked), wasFree: asked.tag === "claimed" && asked.wasFree };
    };

    const first = await wasFree("canvas", "a", "a 1");

    expect(first.wasFree, "a new canvas").toBe(true);
    expect((await wasFree("canvas", "a", "a 1")).wasFree, "the same question again").toBe(false);

    const second = await wasFree("canvas", "a", "a 2", { tag: "again", owner: first.owner });

    expect(second.wasFree, "its owner claims again").toBe(false);
    await journal.giveBack(second.owner, true);

    const third = await wasFree("canvas", "b", "b 1");

    expect(third.wasFree, "after it was given back").toBe(true);
    await journal.giveBack(third.owner, false);
    expect(await journal.claim("canvas", "b", "b 1"), "a late copy").toEqual({
      ...{ tag: "held", address: "", attempt: "", leftMs: 0 },
    });

    const fourth = await wasFree("canvas", "b", "b 2");

    expect(fourth.wasFree, "its owner knew of a hold").toBe(false);
    await journal.giveBack(fourth.owner, true);
    expect((await wasFree("canvas", "b", "b 3")).wasFree, "and the next one did not").toBe(true);
    expect((await wasFree("canvas", "c", "c 1", { tag: "stop" })).wasFree, "a Stop").toBe(false);
  });

  test("only the newest owner of the present history gives a canvas back", async () => {
    const { journal, owner, ask } = await owned();

    await journal.giveBack({ ...owner, history: `not ${owner.history}` }, true);
    await journal.giveBack({ ...owner, fence: owner.fence + 1 }, true);
    expect(await journal.renew(owner)).toBe("held");
    expect(await ask("b", "b 1")).toBe("held by a with a 1");
  });

  test("an owner that claims again gets a new fence, and only with its newest one", async () => {
    const { journal, owner, ask } = await owned();
    const next = await journal.claim("canvas", "a", "a 2", { tag: "again", owner });

    expect(sayAsked(next, owner.fence)).toBe("claimed, a higher fence");
    expect(await journal.commit(firstBatch(owner)), "a batch from before").toMatchObject({
      tag: "fenced",
    });
    expect(await ask("a", "a 3", { tag: "again", owner }), "the old fence").toBe(
      "held by a with a 2",
    );
    expect(
      await isTaken(
        journal.claim("canvas", "a", "a 4", {
          tag: "again",
          owner: { ...ownerOf("canvas", next), canvas: "other" },
        }),
      ),
      "the owner of another canvas",
    ).toBe(false);
    expect(await isTaken(journal.claim("canvas", "a", "")), "no attempt").toBe(false);
  });

  test("a claim for a Stop takes a canvas at once, and loses it only when it is stored", async () => {
    const { journal, owner, ask } = await owned();
    const asked = await journal.claim("canvas", "b", "b 1", { tag: "stop" });

    expect(sayAsked(asked, owner.fence)).toBe("claimed, a higher fence");
    expect(await ask("c", "c 1", { tag: "stop" }), "another Stop").toBe("held by b with b 1");

    const again = await journal.claim("canvas", "b", "b 2", {
      ...{ tag: "again", owner: ownerOf("canvas", asked) },
    });

    expect(await ask("c", "c 2", { tag: "stop" }), "after its owner claimed again").toBe(
      "held by b with b 2",
    );
    await journal.commit(firstBatch(ownerOf("canvas", again)));
    expect(await ask("c", "c 3", { tag: "stop" }), "when it is stored").toBe(
      "claimed, a higher fence",
    );
  });

  test("many claims are extended in one question, each with an answer of its own", async () => {
    const store = await newStore();
    const journal = await store.open("canvas");
    const owner = ownerOf("canvas", await journal.claim("canvas", "a", "a 1"));
    const old = { ...owner, fence: owner.fence - 1 };
    const other = { ...owner, history: `not ${owner.history}` };
    const nobodys = { ...owner, canvas: "nobody's" };

    expect(await journal.extend([old, owner, other, owner, nobodys])).toEqual([
      ...["lost", "held", "lost", "held", "lost"],
    ]);
    expect(await journal.extend([])).toEqual([]);

    const many = Array.from({ length: mostOwners }, () => owner);

    expect(new Set(await journal.extend(many))).toEqual(new Set(["held"]));
    expect(await isTaken(journal.extend([...many, owner])), "one more").toBe(false);
  });

  testWith(
    "a claim runs out after 5 seconds without a save or a timer",
    adapter.time,
    async (time) => {
      const { store, journal, owner, ask } = await owned();
      const batch = firstBatch(owner);
      const wait = () => time(store)("canvas", 3000);

      const extending: ReadonlyArray<
        [what: string, act: () => Promise<Answer | Asked | ReadonlyArray<Extension>>]
      > = [
        ["a save", () => journal.commit(batch)],
        ["the same save again", () => journal.commit(batch)],
        ["the timer", () => journal.extend([owner])],
        ["the same attempt", () => journal.claim("canvas", "a", "a 1")],
      ];

      for (const [what, act] of extending) {
        await wait();
        await act();
        await wait();
        expect(await ask("b", "b 1"), what).toBe("held by a with a 1");
      }

      await wait();
      expect(await journal.extend([owner]), "it ran out, and nobody took it").toEqual(["held"]);
      await wait();
      await journal.renew(owner);
      await wait();
      expect(await journal.renew(owner), "it ran out again, and nobody took it").toBe("held");
      expect(await ask("b", "b 2"), "it ran out").toBe("claimed, a higher fence");
      expect(await journal.extend([owner])).toEqual(["lost"]);
      expect(await journal.commit({ ...batch, batchId: newDecision() })).toMatchObject({
        tag: "fenced",
      });
    },
  );

  testWith("a server that is gone loses its canvas after 2 seconds", adapter.time, async (time) => {
    const { store, journal, owner, ask } = await owned();
    const why = { tag: "no_owner_there" } as const;

    expect(await ask("b", "b 1", why), "at once").toBe("held by a with a 1");
    await time(store)("canvas", 2500);
    expect(await ask("b", "b 2"), "without that reason").toBe("held by a with a 1");
    expect(await ask("b", "b 3", why)).toBe("claimed, a higher fence");
    expect(await ask("c", "c 1", { tag: "stop" })).toBe("claimed, a higher fence");
    await time(store)("canvas", 2500);
    expect(await ask("d", "d 1", why), "a Stop that is not stored yet").toBe("held by c with c 1");
    await time(store)("canvas", 2500);

    const next = await journal.claim("canvas", "d", "d 2", { tag: "stop" });

    expect(sayAsked(next, owner.fence), "it ran out").toBe("claimed, a higher fence");
    expect(next).toMatchObject({ wasFree: false });
    expect(await journal.renew(owner)).toBe("lost");
  });

  testWith("a clock that somebody sets back costs nobody a minute", adapter.time, async (time) => {
    const { store, ask } = await owned();

    await time(store)("canvas", -50);
    expect(await ask("b", "b 1"), "a small step").toBe("held by a with a 1");
    await time(store)("canvas", -60_000);
    expect(await ask("b", "b 2"), "a minute").toBe("claimed, a higher fence");
  });

  test("a client id belongs to one author, in every run of an agent", async () => {
    const store = await newStore();

    await claimed(await store.open("canvas"));

    const { knows, remember } = await store.clients("canvas");
    const ann = { id: "ann" };
    const bot = { id: "ann", agent: { personId: "bob" } };
    const inRun7 = { id: "ann", agent: { personId: "bob", run: 7 } };

    const look = async (client: string, owner: ClientOwner, canvas = "canvas") =>
      (await knows(canvas, client, owner)) ? "known" : "unknown";

    expect(await look("1", ann), "an id that nobody has").toBe("unknown");
    await remember("canvas", "1", ann);
    await remember("canvas", "2", inRun7);
    expect(await look("1", ann)).toBe("known");
    expect(await look("2", bot), "in another run").toBe("known");
    expect(await look("1", { id: "bob" }), "another person").toBe("unknown");
    expect(await look("1", bot), "an agent with this name").toBe("unknown");
    expect(await look("2", ann), "a person with this name").toBe("unknown");
    expect(
      await look("2", { id: "ann", agent: { personId: "carol" } }),
      "the agent of another person",
    ).toBe("unknown");
    expect(
      await look("2", { id: "planner", agent: { personId: "bob" } }),
      "another agent of the same person",
    ).toBe("unknown");
    expect(await look("1", ann, "other"), "another canvas").toBe("unknown");

    await remember("canvas", "é", { id: "é" });
    expect(await look("é", { id: "é" })).toBe("known");

    for (const other of ["É", "e\u0301"]) {
      expect(await look(other, { id: "é" }), "an id with other bytes").toBe("unknown");
      expect(await look("é", { id: other }), "a name with other bytes").toBe("unknown");
    }

    expect(await isTaken(remember("canvas", "1", { id: "bob" })), "a taken id").toBe(false);
    expect(await look("1", ann), "it stays with its author").toBe("known");

    for (const name of ["a\0", "a\ud800", "a".repeat(513)]) {
      expect(await look(name, ann), "an id that no store can keep").toBe("unknown");
      expect(await isTaken(remember("canvas", name, ann))).toBe(false);
      expect(await isTaken(remember("canvas", "3", { id: name }))).toBe(false);
      expect(await isTaken(remember("canvas", "3", { id: "ann", agent: { personId: name } }))).toBe(
        false,
      );
    }

    expect(await isTaken(remember("canvas", "3", { id: "" })), "nobody").toBe(false);
    expect(
      await isTaken(remember("canvas", "3", { id: "ann", agent: { personId: "" } })),
      "an agent of nobody",
    ).toBe(false);
  });

  testWith("a restore ends the claim", adapter.restore, async (restore) => {
    const { store, journal, owner, ask } = await owned();

    await restore(store)("canvas", "second", 0);
    await journal.giveBack(owner, true);
    expect(await journal.extend([owner])).toEqual(["lost"]);
    expect(await ask("a", "a 1"), "a late copy").toBe("held by nobody with nothing");

    const next = await journal.claim("canvas", "a", "a 2", { tag: "again", owner });

    expect(sayAsked(next, owner.fence)).toBe("claimed, a higher fence");
    expect(next, "its last owner did not give it back").toMatchObject({ wasFree: false });
    expect(await ask("b", "b 1")).toBe("held by a with a 2");
  });
}

/** The page checks of a first-party adapter, which knows the budget of one page. */
export function testJournalPages<Given extends Store>(
  adapter: Adapter<Given>,
  pageBytes = 1024 * 1024,
): void {
  const opened = async () => {
    const store = await adapter.newStore();

    onTestFinished(() => store.close());

    return { store, ...(await claimed(await store.open("canvas"))) };
  };

  testWith(
    "the next page checks the head, gaps and a moving start",
    adapter.damage,
    async (damage) => {
      const { store, journal, batch } = await opened();
      const entries = [new Uint8Array(pageBytes), bytes(2), bytes(3)];
      expect(await journal.commit({ ...batch, entries })).toEqual({ tag: "stored", head: 3 });
      const first = await journal.read(batch, 0);
      expect(first.tag === "entries" && first.entries.length).toBe(1);

      const { gets, loses } = damage(store);
      await gets(batch, 4, bytes(4));
      await expect(journal.read(batch, 1)).rejects.toThrow();
      await loses(batch, 4);
      await loses(batch, 2);
      await expect(journal.read(batch, 1)).rejects.toThrow();
      await loses(batch, 1);
      expect(await journal.read(batch, 1)).toEqual({ tag: "starts_at", position: 3 });
      await loses(batch, 3);
      await expect(journal.read(batch, 1)).rejects.toThrow();
    },
  );

  test("a page of the log is bounded by its rows as well as their bytes", async () => {
    const { journal, batch } = await opened();
    const count = 10_000;
    const entry = new Uint8Array();

    for (let head = 0; head < count; head += 1000) {
      const entries = Array.from({ length: Math.min(1000, count - head) }, () => entry);

      expect(
        await journal.commit({ ...batch, batchId: newDecision(), expectedHead: head, entries }),
        `the batch after ${head}`,
      ).toEqual({ tag: "stored", head: head + entries.length });
    }

    const first = await journal.read(batch, 0);

    if (first.tag !== "entries") {
      throw new Error(`the first read gave ${first.tag}`);
    }

    expect(first.head).toBe(count);
    expect(first.entries.length).toBeLessThan(count);
    expect(first.entries.length, "the page holds the crossing row").toBe(
      Math.ceil(pageBytes / eachEntryBytes),
    );
    expect(pageCharge(first.entries.slice(0, -1)), "the rows before the crossing row").toBeLessThan(
      pageBytes,
    );
    expect(pageCharge(first.entries), "the crossing row").toBeGreaterThanOrEqual(pageBytes);

    const second = await journal.read(batch, first.entries.length);

    if (second.tag !== "entries") {
      throw new Error(`the second read gave ${second.tag}`);
    }

    expect(
      pageCharge(second.entries.slice(0, -1)),
      "the next rows before its crossing row",
    ).toBeLessThan(pageBytes);
    expect(pageCharge(second.entries), "the next crossing row").toBeGreaterThanOrEqual(pageBytes);
    expect(
      pageCharge([...first.entries, ...second.entries]),
      "a new page beside the one before it",
    ).toBeLessThanOrEqual(2 * pageBytes + 2 * eachEntryBytes);
  });

  test("a page ends with an entry that reaches its limit exactly", async () => {
    const { journal, batch } = await opened();
    const entry = new Uint8Array(pageBytes - eachEntryBytes);
    const next = bytes(1);

    expect(await journal.commit({ ...batch, entries: [entry, next] })).toEqual({
      tag: "stored",
      head: 2,
    });

    const reading = await journal.read(batch, 0);

    if (reading.tag !== "entries") {
      throw new Error(`the read gave ${reading.tag}`);
    }

    expect(reading.entries).toHaveLength(1);
    expect(reading.entries[0]?.entry.length).toBe(entry.length);
    expect(pageCharge(reading.entries)).toBe(pageBytes);

    const rest = await journal.read(batch, 1);

    if (rest.tag !== "entries") {
      throw new Error(`the read after the limit gave ${rest.tag}`);
    }

    expect(rest.entries).toHaveLength(1);
    expect(Array.from(rest.entries[0]?.entry ?? [])).toEqual([1]);

    const { fence } = await takes(journal, batch.canvas);
    expect(fence).toBeGreaterThan(batch.fence);
    expect(await journal.read(batch, 1)).toEqual({ tag: "other_fence", fence });
  });

  test("a page keeps one entry above its limit whole", async () => {
    const { journal, batch } = await opened();
    const entry = Uint8Array.from({ length: pageBytes * 2 }, (_, index) => index % 251);

    expect(await journal.commit({ ...batch, entries: [entry] })).toEqual({
      tag: "stored",
      head: 1,
    });

    const reading = await journal.read(batch, 0);

    if (reading.tag !== "entries") {
      throw new Error(`the read gave ${reading.tag}`);
    }

    expect(reading.entries).toHaveLength(1);
    expect(reading.entries[0]?.entry.length).toBe(entry.length);
    expect(reading.entries[0]?.entry.every((byte, index) => byte === entry[index])).toBe(true);
    expect(pageCharge(reading.entries)).toBeGreaterThan(pageBytes);
  });
}
