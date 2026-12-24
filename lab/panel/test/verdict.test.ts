import { expect, test } from "vite-plus/test";

import { broken } from "../../sim/src/verdict.ts";
import { verdictOf } from "../src/verdict.ts";

test("a verdict names each broken promise once, with all that was seen", () => {
  expect(
    verdictOf([
      broken("canvases differ", "Ann sees nothing", { tab: 1, about: "missing: card 2" }),
      broken("never live again", "Bo is hello", { tab: 2 }),
      broken("never ended", "edit 2 of Ann is still open", { tab: 1 }),
    ]),
  ).toEqual({
    title: "Broken promise: same-canvas. Broken promise: every-edit-ends",
    reasons: [
      {
        expected: "each page shows what the log gives",
        seen: "canvases differ, missing: Ann sees nothing",
      },
      {
        expected: "a page is live soon after its server and its network are well",
        seen: "never live again: Bo is hello",
      },
      {
        expected: "each edit ends after the bad day",
        seen: "never ended: edit 2 of Ann is still open",
      },
    ],
  });
});

test("a story without a verdict is not called broken", () => {
  expect(verdictOf([{ tag: "timed out", seen: "the story is not over" }])).toEqual({
    title: "No verdict: timed out",
    reasons: [{ seen: "the story is not over" }],
  });
});
