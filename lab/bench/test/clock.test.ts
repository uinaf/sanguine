import { expect, test } from "vite-plus/test";

import { newFakeClock } from "../clock.ts";

test("runs timers in the order of their time, and also those that a timer adds", async () => {
  const clock = newFakeClock();
  const seen: Array<string> = [];

  const note = (what: string) => () => {
    seen.push(`${what} at ${clock.now()}`);
  };

  clock.add(20, note("late"));
  clock.add(5, () => {
    note("early")();
    clock.add(5, note("added"));
  });
  clock.add(15, note("taken away"))();
  clock.add(31, note("after the end"));

  expect(clock.next()).toBe(5);
  await clock.pass(30, async () => {});
  expect(seen).toEqual(["early at 5", "added at 10", "late at 20"]);
  expect([clock.now(), clock.next()]).toEqual([30, 1]);
  await clock.pass(1, async () => {});
  expect(clock.next()).toBeUndefined();
});
