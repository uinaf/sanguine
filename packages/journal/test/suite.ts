import { expect, test } from "vite-plus/test";

import type { Batch, Journal } from "../src/journal.ts";

export type Claimed = { journal: Journal; batch: Batch };

export const bytes = (...content: Array<number>): Uint8Array => new Uint8Array(content);

export const read = async (journal: Journal, after = 0) => journal.read("canvas", "history", after);

/** A canvas that this test owns, and its first batch, which is not stored yet. */
export async function claimed(journal: Journal, canvas = "canvas"): Promise<Claimed> {
  const { history, fence, head } = await journal.claim(canvas);

  return {
    journal,
    batch: {
      ...{ canvas, history, fence, expectedHead: head },
      ...{ batchId: "one", entries: [bytes(1), bytes(2)] },
    },
  };
}

/** Each entry in a word, such as `1: 7` for the byte 7 at position 1, or the error. */
export const whatItReads = (journal: Journal, canvas = "canvas", after = 0): Promise<string> =>
  journal
    .read(canvas, "history", after)
    .then(
      (reading) =>
        reading.tag === "entries"
          ? reading.entries.map(({ position, entry }) => `${position}: ${entry.join()}`).join("; ")
          : reading.tag,
      String,
    );

/** What every adapter must do. A new journal is empty and gives each new canvas the history "history". */
export function testJournal(newJournal: () => Journal): void {
  test("a claim raises the fence and keeps the history", async () => {
    const { journal, batch } = await claimed(newJournal());

    expect(batch).toMatchObject({ history: "history", fence: 1, expectedHead: 0 });
    await journal.commit(batch);
    expect(await journal.claim("canvas")).toEqual({ history: "history", fence: 2, head: 2 });
    expect(await journal.claim("other")).toEqual({ history: "history", fence: 1, head: 0 });
  });

  test("a batch is stored once, also when it is sent again", async () => {
    const { journal, batch } = await claimed(newJournal());

    expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
    expect(await journal.commit(batch)).toEqual({ tag: "stored", head: 2 });
    expect(await read(journal)).toEqual({
      tag: "entries",
      entries: [
        { position: 1, entry: bytes(1) },
        { position: 2, entry: bytes(2) },
      ],
    });
    expect(await read(journal, 1)).toEqual({
      tag: "entries",
      entries: [{ position: 2, entry: bytes(2) }],
    });
    expect(await read(journal, 2)).toEqual({ tag: "entries", entries: [] });
  });

  test("an old owner, another history and another head store nothing", async () => {
    const { journal, batch } = await claimed(newJournal());

    await journal.commit(batch);
    expect(
      await journal.commit({ ...batch, batchId: "two", expectedHead: 3 }),
      "a head that nobody stored",
    ).toEqual({ tag: "conflict", head: 2 });
    expect(await journal.commit({ ...batch, batchId: "two" }), "an older head").toEqual({
      tag: "conflict",
      head: 2,
    });
    await journal.claim("canvas");

    const late = { ...batch, batchId: "two", expectedHead: 2 };

    expect(await journal.commit(late), "an old owner").toEqual({ tag: "fenced", fence: 2 });
    expect(await journal.commit(batch)).toEqual({ tag: "fenced", fence: 2 });
    expect(
      await journal.commit({ ...late, fence: 2, history: "older", entries: [bytes(9)] }),
      "another history",
    ).toEqual({
      tag: "fenced",
      fence: 2,
    });
    expect(await journal.commit({ ...late, canvas: "nobody's" })).toEqual({
      tag: "fenced",
      fence: 0,
    });
    expect(await read(journal)).toMatchObject({ entries: { length: 2 } });
  });

  test("two canvases in one store never touch each other", async () => {
    const journal = newJournal();
    const { batch: ours } = await claimed(journal, "ours");
    const { batch: theirs } = await claimed(journal, "theirs");

    expect(await journal.commit(ours), "after someone claimed another canvas").toEqual({
      tag: "stored",
      head: 2,
    });
    expect(
      await journal.commit({ ...theirs, entries: [bytes(7)] }),
      "after a commit to another canvas",
    ).toEqual({ tag: "stored", head: 1 });
    expect(await whatItReads(journal, "ours")).toBe("1: 1; 2: 2");
    expect(await whatItReads(journal, "theirs")).toBe("1: 7");
  });

  test("a long log is read whole, from any position", async () => {
    const { journal, batch } = await claimed(newJournal());
    const count = 10_001;
    const log = Array.from({ length: count }, (_, index) => bytes(index % 256, index >> 8));
    const words = log.map((entry, index) => `${index + 1}: ${entry.join()}`);

    for (let head = 0; head < count; head += 256) {
      const entries = log.slice(head, head + 256);

      expect(
        await journal.commit({ ...batch, batchId: `after ${head}`, expectedHead: head, entries }),
        `the batch after ${head}`,
      ).toEqual({ tag: "stored", head: head + entries.length });
    }

    for (const after of [0, 1, count - 1, count]) {
      const text = await whatItReads(journal, "canvas", after);
      const seen = text === "" ? [] : text.split("; ");
      const wrong = seen.find((word, index) => word !== words[after + index]);

      expect(`${seen.length} entries, wrong: ${wrong ?? "none"}`, `after ${after}`).toBe(
        `${count - after} entries, wrong: none`,
      );
    }
  });

  test("a new owner that sends the last batch again hears that it is stored", async () => {
    const { journal, batch } = await claimed(newJournal());

    expect(await journal.commit(batch), "the first try").toEqual({ tag: "stored", head: 2 });

    const { fence } = await journal.claim("canvas");

    expect(await journal.commit({ ...batch, fence })).toEqual({ tag: "stored", head: 2 });
    expect(await whatItReads(journal)).toBe("1: 1; 2: 2");
  });
}
