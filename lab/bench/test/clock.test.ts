import { getEventListeners } from "node:events";

import { expect, test } from "vite-plus/test";

import { type FakeClock, newFakeClock, runOut, sleepOn } from "../clock.ts";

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

const sideOf = (clock: FakeClock) => ({
  next: async () => clock.next(),
  pass: (ms: number) => clock.pass(ms, async () => {}),
});

test("a timer of one side happens before a later timer of another side stops it", async () => {
  const [tabs, server] = [newFakeClock(), newFakeClock()];
  const stops: Array<() => void> = [];
  let pings = 0;

  tabs.add(10_000, () => {
    stops.push(
      server.add(5000, () => {
        pings += 1;
      }),
    );
  });
  tabs.add(20_000, () => {
    for (const stop of stops) {
      stop();
    }
  });
  await runOut(600_000, [sideOf(tabs), sideOf(server)]);

  expect([pings, tabs.now(), server.now()]).toEqual([1, 20_000, 20_000]);
});

test("a timer that repeats runs until its last time before the limit", async () => {
  const clock = newFakeClock();
  let ticks = 0;

  const tick = () => {
    ticks += 1;
    clock.add(1000, tick);
  };

  clock.add(1000, tick);
  await runOut(10_500, [sideOf(clock)]);

  expect([ticks, clock.now()]).toEqual([10, 10_000]);
});

test("timers that never end are left out, and one more of the same length is not", async () => {
  const clock = newFakeClock();
  const endless = { ms: 1000, most: 1 };

  clock.add(1000, () => {});
  expect(clock.next(endless)).toBeUndefined();

  const stop = clock.add(1000, () => {});

  expect(clock.next(endless)).toBe(1000);
  stop();
  clock.add(1500, () => {});
  expect([clock.next(endless), clock.next()]).toEqual([1500, 1000]);
});

test("a sleep leaves nothing on the signal and ends early with it", async () => {
  const clock = newFakeClock();
  const over = new AbortController();
  const first = sleepOn(clock, 5, over.signal);

  await clock.pass(5, async () => {});
  await first;
  expect(getEventListeners(over.signal, "abort")).toHaveLength(0);

  const second = sleepOn(clock, 5, over.signal);

  over.abort();
  await second;
  await sleepOn(clock, 5, over.signal);
  expect(clock.next()).toBeUndefined();
});
