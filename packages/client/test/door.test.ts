import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { closeMs } from "../src/browser/budget.ts";
import { newDoor } from "../src/browser/door.ts";

test("a close that takes too long still holds back everybody who comes later", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const said: Array<string> = [];
  const enter = newDoor();
  const written = Promise.withResolvers<void>();

  const come = async (name: string) => {
    try {
      await enter("plan");
      said.push(`${name} is in`);
    } catch (error) {
      said.push(`${name}: ${Error.isError(error) ? error.message : "no error"}`);
    }
  };

  const leave = await enter("plan");

  void leave(written.promise);
  void come("the second");
  await vi.advanceTimersByTimeAsync(closeMs - 1);
  expect(said).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(said).toEqual(["the second: This page is still closing the canvas plan. Try again."]);

  void come("the third");
  await vi.advanceTimersByTimeAsync(closeMs - 1);
  expect(said).toHaveLength(1);
  written.reject(new Error("the device is gone"));
  await vi.advanceTimersByTimeAsync(0);
  expect(said.slice(1)).toEqual(["the third is in"]);
});
