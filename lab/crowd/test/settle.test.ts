import { expect, test } from "vite-plus/test";

import { type Member, sampleOf, settle } from "../src/settle.ts";

const halfway: Member = {
  name: "viewer 0",
  applied: () => 1,
  received: () => 3,
  closes: () => 0,
  again: () => 0,
  waits: () => 0,
};

test("a sample of a page keeps what it applied apart from what it received", () => {
  expect(sampleOf([halfway])).toEqual([{ applied: 1, received: 3 }]);
});

test("settling waits for what a page applied, not for what it received", async () => {
  const waited = await settle([halfway], { last: 3, forMs: 40, backs: [] });

  expect(waited.late).toEqual(["viewer 0: applied 1, received 3"]);
  expect(waited.pages).toEqual([]);
});
