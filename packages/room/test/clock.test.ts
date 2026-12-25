import { getEventListeners } from "node:events";

import { expect, test } from "vite-plus/test";

import { withOwnSignals } from "../src/clock.ts";

test("a sleep that fails leaves no listener", async () => {
  const { signal } = new AbortController();

  const clock = withOwnSignals({
    now: () => 1,
    sleep: async () => {
      throw new Error("no timer is left");
    },
  });

  await expect(clock.sleep(100, signal)).rejects.toThrow("no timer is left");
  expect(getEventListeners(signal, "abort")).toHaveLength(0);
});

test("a sleep that is stopped before it begins does not begin", async () => {
  const asked: Array<number> = [];

  const clock = withOwnSignals({
    now: () => 1,
    sleep: async (ms) => {
      asked.push(ms);
    },
  });

  await clock.sleep(100, AbortSignal.abort());
  expect(asked).toEqual([]);
});
