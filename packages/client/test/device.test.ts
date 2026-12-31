import { getEventListeners } from "node:events";

import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { answerMs } from "../src/browser/budget.ts";
import { newOpener } from "../src/browser/device.ts";

function stubDevice(request: EventTarget) {
  vi.stubGlobal("indexedDB", { open: () => request });
  vi.stubGlobal("sessionStorage", {
    getItem: () => null,
    setItem: () => {},
  });
  vi.stubGlobal("navigator", {
    locks: {
      request: (
        _name: string,
        _options: object,
        callback: (lock: object) => Promise<void> | undefined,
      ) => Promise.resolve(callback({})),
      query: async () => ({ held: [] }),
    },
  });
}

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

test("a request that answers leaves no timer and no listener behind", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const close = vi.fn<() => void>();
  const request = Object.assign(new EventTarget(), { result: { close } });

  stubDevice(request);

  const opened = newOpener()("one", () => {});

  await vi.advanceTimersByTimeAsync(0);
  request.dispatchEvent(new Event("success"));
  await expect(opened).resolves.toMatchObject({ device: {}, closedTabs: {} });
  expect(vi.getTimerCount()).toBe(0);
  expect(getEventListeners(request, "success")).toHaveLength(0);
  expect(getEventListeners(request, "error")).toHaveLength(0);
});

test("a request that fails leaves no timer, and a late store still closes", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const close = vi.fn<() => void>();
  const cause = new Error("the disk is gone");
  const request = Object.assign(new EventTarget(), { error: cause, result: { close } });

  stubDevice(request);

  const opened = newOpener()("one", () => {});

  await vi.advanceTimersByTimeAsync(0);
  request.dispatchEvent(new Event("error"));
  await expect(opened).rejects.toMatchObject({
    name: "DeviceUnavailable",
    cause: { message: "the device does not answer", cause },
  });
  expect(vi.getTimerCount()).toBe(0);
  expect(getEventListeners(request, "error")).toHaveLength(0);
  request.dispatchEvent(new Event("success"));
  expect(close).toHaveBeenCalledTimes(1);
});
