import { setTimeout as sleep } from "node:timers/promises";

import { expect, test } from "vite-plus/test";

import { type Member, sampleOf, settle } from "../src/settle.ts";

const memberAt = (applied: () => number): Member => ({
  name: "viewer 0",
  applied,
  received: () => 3,
  closes: () => 0,
  again: () => 0,
  waits: () => 0,
});

const halfway = memberAt(() => 1);

test("a sample of a page keeps what it applied apart from what it received", () => {
  expect(sampleOf([halfway])).toEqual([{ applied: 1, received: 3 }]);
});

test("settling waits for what a page applied, not for what it received", async () => {
  const waited = await settle([halfway], { last: 3, since: Date.now(), forMs: 40, backs: [] });

  expect(waited.late).toEqual(["viewer 0: applied 1, received 3"]);
  expect(waited.pages).toEqual([]);
});

test("a page that catches up only after the deadline is still late", async () => {
  let applied = 0;
  const late = memberAt(() => applied);
  const since = Date.now();

  setTimeout(() => {
    applied = 3;
  }, 70);

  const waited = await settle([late], { last: 3, since, forMs: 30, backs: [] });

  await sleep(60);
  expect(applied).toBe(3);
  expect(waited.late).toEqual(["viewer 0: applied 0, received 3"]);
  expect(waited.tookMs).toBeGreaterThanOrEqual(30);
});

test("no look inside the deadline proves nothing, however complete the first look is", async () => {
  const whole = memberAt(() => 3);
  const waited = await settle([whole], { last: 3, since: Date.now() - 100, forMs: 30, backs: [] });

  expect(waited.late).toEqual([]);
  expect(waited.unobserved).toBe(true);
  expect(waited.tookMs).toBeGreaterThanOrEqual(100);
});

test("a page that catches up before the deadline is accepted", async () => {
  let applied = 0;
  const soon = memberAt(() => applied);
  const since = Date.now();

  setTimeout(() => {
    applied = 3;
  }, 10);

  const waited = await settle([soon], { last: 3, since, forMs: 200, backs: [] });

  expect(waited.late).toEqual([]);
  expect(waited.tookMs).toBeLessThan(200);
});
