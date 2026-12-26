import { setImmediate } from "node:timers/promises";

import type { ClaimingJournal } from "@sanguine.build/journal";
import { expect, test } from "vite-plus/test";

import { objectStores } from "../../journal/test/object/store.ts";
import { type Objects, startObjects } from "../../journal/test/object/workerd.ts";
import { keepWithObject } from "../src/claims.ts";

const { signal } = new AbortController();

type Renew = ClaimingJournal["renew"];

async function opened(renew: Renew) {
  let questions = 0;
  let ids = 0;
  const time = { ms: 1000 };

  const claims = keepWithObject({
    now: () => time.ms,
    newId: () => `${(ids += 1)}`,
    journal: {
      claim: async () => ({
        tag: "claimed",
        history: "history",
        fence: 1,
        head: 0,
        earlier: [],
        wasFree: true,
      }),
      renew: async (owner) => {
        questions += 1;

        return renew(owner);
      },
    },
  });

  const { kept } = await claims.open("canvas", signal);

  return { kept, time, questions: () => questions };
}

const now = async (answer: true | Promise<boolean>) =>
  Promise.race([answer, setImmediate("quiet" as const)]);

test("an object shows its canvas for 5 seconds after each proof, and asks only when somebody wants to see it", async () => {
  const { kept, time, questions } = await opened(async () => "held");

  time.ms += 4999;
  expect(kept.mayShow()).toBe(true);
  time.ms += 60_000;
  expect(questions(), "while nobody asks").toBe(0);
  expect(await Promise.all([kept.mayShow(), kept.mayShow()])).toEqual([true, true]);
  expect(questions(), "one for both").toBe(1);

  const extended = kept.extending();

  time.ms += 3000;
  extended();
  time.ms += 1999;
  expect(kept.mayShow(), "a save counts from its question").toBe(true);
  time.ms += 1;
  expect(kept.mayShow()).not.toBe(true);
});

test("an object that is not the object any more shows nothing and ends its room", async () => {
  for (const renew of [async () => "lost" as const, () => Promise.reject(new Error("gone"))]) {
    const { kept, time } = await opened(renew);

    time.ms += 5000;
    expect(await kept.mayShow()).toBe(false);
    expect(kept.lost.aborted).toBe(true);
    expect(await kept.mayShow()).toBe(false);
  }
});

test("while the disk does not answer the object is quiet, and an answer that took too long proves nothing", async () => {
  const answers = [Promise.withResolvers<"held">(), Promise.withResolvers<"held">()];
  let next = 0;

  const { kept, time, questions } = await opened(
    () => answers[next++]?.promise ?? Promise.resolve("lost"),
  );

  time.ms += 5000;

  const mayShow = kept.mayShow();

  expect(await now(mayShow)).toBe("quiet");
  time.ms += 5000;
  answers[0]?.resolve("held");
  expect(await now(mayShow), "the proof is 5 seconds old").toBe("quiet");
  expect(questions()).toBe(2);
  answers[1]?.resolve("held");
  expect(await mayShow).toBe(true);
});

test("after a crash the object has its canvas at once, with a new fence", async () => {
  const objects: Objects = await startObjects();

  try {
    const store = await objectStores(() => objects).newStore();
    const journal = await store.open("canvas");

    const open = async () =>
      keepWithObject({ journal, now: Date.now, newId: () => crypto.randomUUID() }).open(
        "canvas",
        signal,
      );

    const first = await open();
    const second = await open();
    const { history, fence } = first.claim;

    expect(second.claim).toMatchObject({ history, fence: fence + 1 });
    expect(await journal.renew({ canvas: "canvas", history, fence })).toBe("lost");
  } finally {
    await objects.stop();
  }
});
