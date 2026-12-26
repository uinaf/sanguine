import { expect, test } from "vite-plus/test";

import { isFull, NoSpace, openSpace } from "../src/full.ts";
import type { Answer, Batch } from "../src/journal.ts";

const stored = { tag: "stored", head: 1 } as const;
const full = { tag: "failed", reason: "full" } as const;
const maybeFull = { tag: "unknown", reason: "full" } as const;

function listen() {
  const heard: Array<string> = [];

  const state: { answer: Answer; ms: number; left: number; below: number } = {
    ...{ answer: stored, ms: 0, left: Infinity, below: 1000 },
  };

  const space = openSpace({
    steady: () => state.ms,
    began: (canvas) => {
      heard.push(`full: ${canvas}`);
    },
    ended: () => {
      heard.push("over");
    },
    low: {
      ask: () => ({ leftBytes: state.left, below: state.below }),
      tell: (left) => {
        heard.push(`only ${left} left`);
      },
    },
  });

  const claim = {
    tag: "claimed",
    history: "history",
    fence: 1,
    head: 0,
    wasFree: true,
    earlier: [],
  } as const;

  const journal = space.watch({
    commit: async (_: Batch) => state.answer,
    claim: async (_: string, __: string, ___: string) => ({ ...claim, earlier: [] }),
  });

  return {
    ...{ heard, space, state },
    claims: (canvas: string) => journal.claim(canvas, "address", "attempt"),
    saves: async (canvas: string, answer: Answer, afterMs = 5000) => {
      state.answer = answer;
      state.ms += afterMs;

      const owner = { canvas, history: "history", fence: 1, log: "" };

      expect(await journal.commit({ ...owner, expectedHead: 0, batchId: "1", entries: [] })).toBe(
        answer,
      );
    },
  };
}

test("the operator hears once that the storage is full, and once that it is over", async () => {
  const { heard, saves } = listen();

  await saves("plan", stored);
  expect(heard).toEqual([]);

  for (let times = 0; times < 100; times += 1) {
    await saves("plan", times % 2 === 0 ? full : maybeFull);
  }

  expect(heard).toEqual(["full: plan"]);
  await saves("plan", stored);
  await saves("plan", stored);
  expect(heard).toEqual(["full: plan", "over"]);
  await saves("plan", full);
  expect(heard).toEqual(["full: plan", "over", "full: plan"]);
});

test("a small save that still fits is not the end, while another canvas waits for space", async () => {
  const { heard, saves } = listen();

  for (let times = 0; times < 10; times += 1) {
    await saves("large", full);
    await saves("small", stored);
  }

  expect(heard).toEqual(["full: large"]);
  await saves("large", stored);
  expect(heard).toEqual(["full: large", "over"]);
});

test("a canvas that closed while it waited does not hide the end, nor the next time", async () => {
  const { heard, saves } = listen();

  await saves("closed", full);
  await saves("plan", stored, 20_000);
  expect(heard, "it may still ask").toEqual(["full: closed"]);
  await saves("plan", stored, 1);
  expect(heard).toEqual(["full: closed", "over"]);
  await saves("plan", full);
  expect(heard).toEqual(["full: closed", "over", "full: plan"]);
});

test("a save that fails for another reason says nothing about space", async () => {
  const { heard, saves } = listen();

  await saves("plan", { tag: "failed", reason: "unavailable" });
  await saves("plan", { tag: "unknown" });
  await saves("plan", { tag: "conflict", head: 3 });
  expect(heard).toEqual([]);
});

test("a canvas that cannot even open is told once, and a claim ends it", async () => {
  const { heard, space, claims } = listen();

  for (let times = 0; times < 10; times += 1) {
    space.hearFull("plan");
  }

  expect(heard).toEqual(["full: plan"]);
  await claims("plan");
  expect(heard).toEqual(["full: plan", "over"]);
});

test("a claim says nothing about saving, because it may use what is kept for it", async () => {
  const { heard, space, saves, claims } = listen();

  await saves("plan", full);
  space.hearFull("plan");
  await claims("plan");
  await claims("party");
  await saves("plan", full, 30_000);
  await claims("party");
  expect(heard).toEqual(["full: plan"]);
  await saves("plan", stored);
  expect(heard).toEqual(["full: plan", "over"]);
});

test("the operator hears once that little is left, and again only after there was clearly more", async () => {
  const { heard, space, state, saves } = listen();

  for (const left of [1000, 999, 500, 1100, 900, 1249]) {
    state.left = left;
    space.look();
  }

  expect(heard).toEqual(["only 999 left"]);
  state.left = 1250;
  space.look();
  state.left = 800;
  await saves("plan", stored);
  await saves("plan", stored);
  expect(heard).toEqual(["only 999 left", "only 800 left"]);

  state.left = 5000;
  space.look();
  state.below = 10_000;
  space.look();
  expect(heard, "the disk became larger").toEqual([
    ...["only 999 left", "only 800 left"],
    "only 5000 left",
  ]);
});

test("knows a full disk in what caused an error, and nothing else", () => {
  const sqlite = Object.assign(new Error("database or disk is full"), { errcode: 13 });
  const postgres = Object.assign(new Error("could not extend file"), { code: "53100" });
  const locked = Object.assign(new Error("database is locked"), { errcode: 5 });

  expect(
    [
      sqlite,
      new Error("the room does not open", { cause: new Error("", { cause: postgres }) }),
    ].map(isFull),
  ).toEqual([true, true]);
  expect(isFull(new Error("a client could not join", { cause: new NoSpace("no space") }))).toBe(
    true,
  );
  expect([locked, new Error("full")].map(isFull)).toEqual([false, false]);
});
