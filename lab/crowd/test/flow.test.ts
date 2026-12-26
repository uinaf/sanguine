import { expect, test } from "vite-plus/test";

import { flowOf } from "../src/flow.ts";
import type { Made } from "../src/load.ts";

const made = (at: number, ms: number | null, end = "saved"): Made => ({
  ...{ mark: at, cards: 1, who: "agent", at, ms, end, sentMs: 0 },
});

const work = { from: 1000, seconds: 2 };

test("the flow counts what was made, what was saved in time and what piled up", () => {
  const all = [made(1000, 100), made(1050, 2500), made(1080, 10, "changed"), made(2900, 400)];

  expect(flowOf(all, work)).toEqual({
    ...{ made: 2, saved: 0.5, mostOpen: 3, openAtEnd: 2, lastAnswerMs: 550 },
  });
});

test("an edit without an answer stays open for ever", () => {
  expect(flowOf([made(1000, null, "open")], work)).toEqual({
    ...{ made: 0.5, saved: 0, mostOpen: 1, openAtEnd: 1, lastAnswerMs: Number.POSITIVE_INFINITY },
  });
});

test("an answer and the next edit at the same moment do not count as two", () => {
  expect(flowOf([made(1000, 100), made(1100, 100)], work).mostOpen).toBe(1);
});
