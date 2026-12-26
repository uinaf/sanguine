import { setImmediate } from "node:timers/promises";

import type { ClaimingJournal } from "@sanguine.build/journal";
import { expect, test } from "vite-plus/test";

import { objectStores } from "../../journal/test/object/store.ts";
import { type Objects, startObjects } from "../../journal/test/object/workerd.ts";
import { keepWithObject } from "../src/claims.ts";

const holdMs = 4000;

const { signal } = new AbortController();

type Renew = ClaimingJournal["renew"];

function newStorage() {
  const kept = new Map<string, string>();

  return {
    kept,
    get: async (key: string) => kept.get(key),
    put: async (key: string, value: string) => {
      kept.set(key, value);
    },
  };
}

async function opened(renew: Renew, storage = newStorage(), time = { ms: 1000 }) {
  let questions = 0;
  let ids = 0;

  const claims = keepWithObject({
    storage,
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

test("before a hold the object stores until when it can exist, and the next one waits so long", async () => {
  const storage = newStorage();
  const { kept, time, questions } = await opened(async () => "held", storage);

  expect(kept.agentsWaitMs(), "nobody ever held something").toBe(0);

  const answers = [kept.mayHold(holdMs), kept.mayHold(holdMs)];

  expect(answers).not.toContain(true);
  expect(await Promise.all(answers)).toEqual([true, true]);
  expect(questions(), "one for both").toBe(1);
  expect((await opened(async () => "held", storage, time)).kept.agentsWaitMs()).toBe(5000 + 1000);
  time.ms += 1000;
  expect(kept.mayHold(holdMs), "it ends with the proof").toBe(true);
  expect((await opened(async () => "held", storage, time)).kept.agentsWaitMs()).toBe(4000 + 1000);
  expect(kept.leftMs()).toBe(holdMs);
  time.ms += 1;
  expect(kept.mayHold(holdMs)).not.toBe(true);
  await setImmediate();

  const next = await opened(async () => "held", storage, time);

  expect(next.kept.agentsWaitMs()).toBe(5000 + 1000);
  time.ms += 5999;
  expect(next.kept.agentsWaitMs()).toBe(1);
  time.ms += 1;
  expect(next.kept.agentsWaitMs()).toBe(0);

  const later = await opened(async () => "held", storage, time);

  expect(later.kept.agentsWaitMs(), "the hold is long over").toBe(0);
});

test("a clock that was set back or a moment that nobody can read costs agents one wait", async () => {
  for (const moment of ["9000000", "soon"]) {
    const storage = newStorage();

    await storage.put("holds", moment);

    const { kept, time } = await opened(async () => "held", storage);

    expect(kept.agentsWaitMs()).toBe(6000);
    time.ms += 6000;
    expect(kept.agentsWaitMs()).toBe(0);
  }
});

test("nobody gets a hold that the disk does not have", async () => {
  const lost = await opened(async () => "lost");

  expect(await lost.kept.mayHold(holdMs)).toBe(false);
  expect(lost.kept.lost.aborted).toBe(true);

  const storage = { ...newStorage(), put: () => Promise.reject(new Error("gone")) };
  const { kept, questions } = await opened(async () => "held", storage);

  expect(await kept.mayHold(holdMs)).toBe(false);
  expect(kept.lost.aborted).toBe(true);
  expect(questions()).toBe(0);

  const answer = Promise.withResolvers<"held">();
  const slow = await opened(() => answer.promise);
  const mayHold = slow.kept.mayHold(holdMs);

  slow.time.ms += 1001;
  answer.resolve("held");
  expect(await mayHold, "the moment is too near for a whole hold").toBe(false);
  expect(slow.kept.lost.aborted).toBe(false);
});

test("after a crash the object has its canvas at once, with a new fence", async () => {
  const objects: Objects = await startObjects();

  try {
    const store = await objectStores(() => objects).newStore();
    const journal = await store.open("canvas");

    const open = async () =>
      keepWithObject({
        ...{ journal, storage: newStorage() },
        ...{ now: Date.now, newId: () => crypto.randomUUID() },
      }).open("canvas", signal);

    const first = await open();
    const second = await open();
    const { history, fence } = first.claim;

    expect(second.claim).toMatchObject({ history, fence: fence + 1 });
    expect(await journal.renew({ canvas: "canvas", history, fence })).toBe("lost");
  } finally {
    await objects.stop();
  }
});
