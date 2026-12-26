import { expect, test } from "vite-plus/test";

import { newApplied } from "../src/applied.ts";

test("the moment an entry was applied stays its own, also when a later batch passes it", () => {
  const applied = newApplied();
  const heard: Array<{ at: number; position: number }> = [];

  applied.advance(10);

  applied.when(4, (at) => {
    heard.push({ at, position: 4 });
  });
  applied.when(12, (at) => {
    heard.push({ at, position: 12 });
  });
  applied.advance(15);

  expect(applied.position()).toBe(15);
  expect(heard.map(({ position }) => position)).toEqual([4, 12]);
  expect(heard[1]?.at ?? 0).toBeGreaterThanOrEqual(heard[0]?.at ?? 0);
});

test("an entry that only arrives later is answered when it is applied", async () => {
  const applied = newApplied();
  const done = Promise.withResolvers<number>();

  applied.when(3, done.resolve);
  applied.advance(2);
  applied.advance(3);

  await expect(done.promise).resolves.toBeGreaterThan(0);
});

test("another, shorter history replaces what was applied before", () => {
  const applied = newApplied();

  applied.advance(10);
  applied.restart(2);

  expect(applied.position()).toBe(2);
});
