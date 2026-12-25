import { getEventListeners } from "node:events";
import { setImmediate as settle } from "node:timers/promises";

import { expect, test } from "vite-plus/test";

import { type Memory, openMemory, type Slot } from "../src/memory.ts";

const mebibyte = 1024 * 1024;
const { signal: never } = new AbortController();

async function take(memory: Memory, bytes: number): Promise<Slot> {
  const slot = await memory.take(bytes, never);

  if (slot.tag !== "slot") {
    throw new Error(slot.tag);
  }

  return slot;
}

function follow(memory: Memory, name: string, bytes: number, order: Array<string>) {
  const stop = new AbortController();

  const done = memory.take(bytes, stop.signal).then((answer) => {
    order.push(`${name} ${answer.tag}`);

    return answer;
  });

  return { stop, done };
}

test("saves hold at most 64 MiB, and the next one waits", async () => {
  const memory = openMemory();
  const order: Array<string> = [];
  const first = await take(memory, 40 * mebibyte);

  await take(memory, 24 * mebibyte);

  const { done, stop } = follow(memory, "third", 1, order);

  await settle();
  expect(order).toEqual([]);
  first.release();
  await done;
  expect(order).toEqual(["third slot"]);
  expect(getEventListeners(stop.signal, "abort")).toHaveLength(0);
});

test("a save that needs all of the memory gets it", async () => {
  const memory = openMemory();
  const order: Array<string> = [];
  const first = await take(memory, 1);
  const { done } = follow(memory, "all", 64 * mebibyte, order);

  await settle();
  first.release();
  await done;
  expect(order).toEqual(["all slot"]);
});

test("a small save does not pass a large one that waits", async () => {
  const memory = openMemory();
  const order: Array<string> = [];
  const first = await take(memory, 40 * mebibyte);
  const large = follow(memory, "large", 50 * mebibyte, order);
  const small = follow(memory, "small", mebibyte, order);

  await settle();
  expect(order).toEqual([]);
  first.release();
  await Promise.all([large.done, small.done]);
  expect(order).toEqual(["large slot", "small slot"]);
});

test("32 saves wait, and the next one hears busy", async () => {
  const memory = openMemory();
  const order: Array<string> = [];
  const first = await take(memory, 64 * mebibyte);
  const waiting = Array.from({ length: 32 }, (_, index) => follow(memory, `${index}`, 1, order));

  expect(await memory.take(1, never)).toEqual({ tag: "busy" });
  first.release();
  await Promise.all(waiting.map(({ done }) => done));
  expect(order).toHaveLength(32);
});

test("a save that stops while it waits leaves the line, and the ones behind it go on", async () => {
  const memory = openMemory();
  const order: Array<string> = [];

  await take(memory, 40 * mebibyte);

  const large = follow(memory, "large", 50 * mebibyte, order);
  const small = follow(memory, "small", mebibyte, order);

  large.stop.abort();
  await Promise.all([large.done, small.done]);
  expect(order.toSorted()).toEqual(["large stopped", "small slot"]);
  await take(memory, 23 * mebibyte);
  expect(await memory.take(1, AbortSignal.abort())).toEqual({ tag: "stopped" });
});

test("a slot is given back once", async () => {
  const memory = openMemory();
  const order: Array<string> = [];
  const first = await take(memory, 32 * mebibyte);

  await take(memory, 32 * mebibyte);
  first.release();
  first.release();
  await take(memory, 32 * mebibyte);
  follow(memory, "too much", 1, order);
  await settle();
  expect(order).toEqual([]);
});

test("a save that never fits is a mistake of the caller", async () => {
  await expect(openMemory().take(64 * mebibyte + 1, never)).rejects.toThrow("never fits");
});
