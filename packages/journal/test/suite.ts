import { maxBytes } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test, type TestContext } from "vite-plus/test";

import type { Answer, Batch, Claim, EditId, Journal, Known } from "../src/journal.ts";
import { type Step, steps } from "./steps.ts";

export type Store = {
  /** The journal that has this canvas. A store may keep each canvas in a place of its own. */
  open: (canvas: string) => Promise<Journal>;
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

/** Changes a store without the journal. */
export type Damage = {
  loses: (canvas: string, position: number) => Promise<void>;
  gets: (canvas: string, position: number, entry: Uint8Array) => Promise<void>;
};

/** What a store cannot do, and where the suite says so. */
export type LeftOut = { leftOut: string; tell: (line: string) => void };

export type Adapter<Given extends Store> = {
  newStore: () => Promise<Given>;
  secondProcess: ((store: Given) => Promise<Writer>) | LeftOut;
  damage: ((store: Given) => Damage) | LeftOut;
};

export type Claimed = { journal: Journal; batch: Batch };

export const bytes = (...content: Array<number>): Uint8Array => new Uint8Array(content);

let decisions = 0;

const newDecision = (): string => `decision ${(decisions += 1)}`;

/** A canvas that this test owns, and its first batch, which is not stored yet. */
export async function claimed(journal: Journal, canvas = "canvas"): Promise<Claimed> {
  const { history, fence, head } = await journal.claim(canvas);

  return {
    journal,
    batch: {
      ...{ canvas, history, fence, expectedHead: head },
      ...{ batchId: newDecision(), entries: [bytes(1), bytes(2)] },
    },
  };
}

/** Each entry in a word, such as `1: 7` for the byte 7 at position 1. */
export const whatItReads = (
  journal: Journal,
  { canvas, history }: Pick<Batch, "canvas" | "history">,
  after = 0,
): Promise<string> =>
  journal.read(canvas, history, after).then(
    (reading) => {
      switch (reading.tag) {
        case "entries":
          return reading.entries
            .map(({ position, entry }) => `${position}: ${entry.join()}`)
            .join("; ");
        case "starts_at":
          return `starts at ${reading.position}`;
        case "restored":
          return `restored to ${reading.history}`;
      }
    },
    () => "an error",
  );

const newEditId = (madeAt: number): EditId => ({
  madeAt,
  random: crypto.getRandomValues(new Uint8Array(16)),
});

const at = (position: number, id: EditId): EditId & Known => ({
  ...id,
  position,
  digest: Uint8Array.from({ length: 32 }, (_, index) => (position >> (8 * index)) % 256),
});

const whereItFinds = (
  journal: Journal,
  { canvas, history }: Pick<Batch, "canvas" | "history">,
  ids: ReadonlyArray<EditId>,
): Promise<string> =>
  journal.find(canvas, history, ids).then(
    (finding) =>
      finding.tag === "restored"
        ? `restored to ${finding.history}`
        : finding.edits
            .map((edit) => {
              if (edit === undefined) {
                return "none";
              }

              const { digest } = at(edit.position, { madeAt: 0, random: bytes() });

              return edit.digest.join() === digest.join()
                ? `${edit.position}`
                : `${edit.position} with another digest`;
            })
            .join(", "),
    () => "an error",
  );

function whatItSays(answer: Answer | undefined, head: number): string {
  if (answer === undefined) {
    return "no answer";
  }

  return answer.tag === "stored" && answer.head !== head
    ? `stored with the head ${answer.head}, not ${head}`
    : answer.tag;
}

const inOneLine = (start: number, entries: ReadonlyArray<Uint8Array>): string =>
  entries.map((entry, index) => `${start + index}: ${entry.join()}`).join("; ");

function testWith<Ability extends object>(
  name: string,
  ability: Ability | LeftOut,
  run: (ability: Ability) => Promise<void>,
): void {
  test(name, async ({ skip }: TestContext) => {
    if ("leftOut" in ability) {
      ability.tell(`left out: ${name}, because ${ability.leftOut}\n`);
      skip(ability.leftOut);
    } else {
      await run(ability);
    }
  });
}

/** What every adapter must do. */
export function testJournal<Given extends Store>(adapter: Adapter<Given>): void {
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

    const again = await journal.claim("canvas");
    const other = await (await store.open("other")).claim("other");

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

    const { fence } = await journal.claim("canvas");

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

    const next = await journal.claim(canvas);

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
    await journal.claim("canvas");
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
    await journal.claim("canvas");
    expect(await journal.commit(next(old, {})), "an old owner").toMatchObject({ tag: "fenced" });
    expect(await whereItFinds(journal, batch, [stored, late, old])).toBe("1, none, none");
  });

  test("an edit that the log has is never stored again", async () => {
    const { journal, batch } = await opened();
    const id = newEditId(0);
    const again = { ...batch, batchId: newDecision(), expectedHead: 2, edits: [at(3, id)] };

    await journal.commit({ ...batch, edits: [at(1, id)] });

    const { tag } = await journal.commit(again);

    expect(tag === "stored" ? `stored: ${await whatItReads(journal, batch)}` : "not stored").toBe(
      "not stored",
    );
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

    expect(twice.tag === "stored" ? "stored" : "not stored", "twice in one batch").toBe(
      "not stored",
    );
    expect(await whereItFinds(journal, batch, [twin])).toBe("none");
    expect(await whatItReads(journal, batch), "nothing of that batch").toBe(
      "1: 1; 2: 2; 3: 1; 4: 2",
    );
    expect(
      await journal.commit({ ...batch, batchId: newDecision(), expectedHead: 4 }),
      "the batch after it",
    ).toEqual({ tag: "stored", head: 6 });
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

    expect(`${found.length} edits, wrong: ${wrong ?? "none"}`).toBe(
      `${ids.length} edits, wrong: none`,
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

  test("the largest entry of the schema is stored and read whole", async () => {
    const { journal, batch } = await opened();
    const largest = Uint8Array.from({ length: maxBytes.entry }, (_, index) => index % 251);

    expect(await journal.commit({ ...batch, entries: [largest] })).toEqual({
      tag: "stored",
      head: 1,
    });

    const reading = await journal.read("canvas", batch.history, 0);
    const [row] = reading.tag === "entries" ? reading.entries : [];
    const wrong = largest.findIndex((byte, index) => row?.entry[index] !== byte);

    expect({ length: row?.entry.length, wrong }).toEqual({ length: largest.length, wrong: -1 });
  });

  test("a new owner that sends the last batch again hears that it is stored", async () => {
    const { journal, batch } = await opened();

    expect(await journal.commit(batch), "the first try").toEqual({ tag: "stored", head: 2 });

    const { fence } = await journal.claim("canvas");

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

    const answer = await journal.read("nobody's", "any", 0).then(
      ({ tag }) => (tag === "entries" ? "a log" : "no log"),
      () => "no log",
    );

    expect(answer).toBe("no log");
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
          const places = (await whereItFinds(journal, batch, ids)).split(", ");
          const stored = places.filter((place) => place !== "none").length;

          if (places.some((place, index) => place !== (index < stored ? `${index + 1}` : "none"))) {
            wrong.push(places.join());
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

  for (const step of steps) {
    testWith(
      `a process that is killed ${step} leaves a whole batch or none`,
      adapter.secondProcess,
      async (secondProcess) => {
        const { store, journal, batch } = await opened();
        const next = { ...batch, batchId: newDecision(), expectedHead: 2 };
        const isStored = step === "after the commit";

        await journal.commit(batch);
        await (await secondProcess(store)).dies(next, step);

        const { fence, head } = await journal.claim("canvas");
        const log = await whatItReads(journal, batch);

        expect({ head, log }).toEqual({
          head: isStored ? 4 : 2,
          log: isStored ? "1: 1; 2: 2; 3: 1; 4: 2" : "1: 1; 2: 2",
        });
        expect(await journal.commit({ ...next, fence }), "the same batch again").toEqual({
          tag: "stored",
          head: 4,
        });
        expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2; 3: 1; 4: 2");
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
        await damage(store).loses(canvas, lost);
        expect(await whatItReads(journal, batch), canvas).toBe(answer);
      }
    },
  );

  testWith("an edit is found, also when its entry is gone", adapter.damage, async (damage) => {
    const { store, journal, batch } = await opened();
    const ids = [newEditId(0), newEditId(0)];

    await journal.commit({ ...batch, edits: ids.map((id, index) => at(index + 1, id)) });
    await damage(store).loses(batch.canvas, 1);
    expect(await whereItFinds(journal, batch, ids)).toBe("1, 2");
  });

  testWith("a position that is taken is never written again", adapter.damage, async (damage) => {
    const { store, journal, batch } = await opened();
    const { loses, gets } = damage(store);

    await gets("canvas", 2, bytes(9));

    const { tag } = await journal.commit(batch);

    expect(tag === "stored" ? `stored: ${await whatItReads(journal, batch)}` : "not stored").toBe(
      "not stored",
    );
    await loses("canvas", 2);
    expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
    expect(await whatItReads(journal, batch)).toBe("1: 1; 2: 2");
  });
}
