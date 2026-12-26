import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { answerMs } from "../src/browser/budget.ts";
import { newOpener } from "../src/browser/device.ts";

test("a store that opens after the page gave up on it is closed again", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const close = vi.fn<() => void>();
  const request = Object.assign(new EventTarget(), { result: { close } });

  vi.stubGlobal("indexedDB", { open: () => request });

  const opened = expect(newOpener()("one", () => {})).rejects.toMatchObject({
    cause: { name: "DeviceBlocked" },
  });

  await vi.advanceTimersByTimeAsync(answerMs);
  await opened;
  expect(close).not.toHaveBeenCalled();
  request.dispatchEvent(new Event("success"));
  expect(close).toHaveBeenCalledTimes(1);
});
