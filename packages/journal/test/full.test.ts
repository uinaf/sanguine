import { expect, test } from "vite-plus/test";

import { tellFull } from "../src/full.ts";
import type { Answer, Batch } from "../src/journal.ts";

const stored = { tag: "stored", head: 1 } as const;
const full = { tag: "failed", reason: "full" } as const;
const maybeFull = { tag: "unknown", reason: "full" } as const;

function listen() {
  const heard: Array<string> = [];
  const state: { answer: Answer; ms: number } = { answer: stored, ms: 0 };

  const journal = tellFull(
    { commit: async (_: Batch) => state.answer },
    {
      steady: () => state.ms,
      began: (canvas) => {
        heard.push(`full: ${canvas}`);
      },
      ended: () => {
        heard.push("over");
      },
    },
  );

  return {
    heard,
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
