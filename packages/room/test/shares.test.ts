import { expect, test } from "vite-plus/test";

import { usualMemory } from "../src/budget.ts";
import { memoryOf, newShares, type Shares } from "../src/shares.ts";

const [KiB, MiB] = [1024, 1024 * 1024];

function fill({ take }: Shares, client: string, bytes: number): number {
  let sum = 0;

  while (sum < 64 * MiB && take(client, bytes) !== undefined) {
    sum += bytes;
  }

  return sum;
}

test("one client gets the shared half and its own place, and no more", () => {
  const shares = newShares(usualMemory);

  expect(fill(shares, "bob", MiB) / MiB, "MiB in large edits").toBe(16);
  expect(fill(shares, "bob", KiB) / KiB, "KiB in small edits after them").toBe(32);
});

test("while others flood the canvas, 512 clients still get 32 KiB each", () => {
  const shares = newShares(usualMemory);

  fill(shares, "bob", MiB);

  const places = Array.from({ length: 513 }, (_, index) => fill(shares, `ann ${index}`, KiB) / KiB);

  expect(places.filter((size) => size === 32).length, "clients with 32 KiB").toBe(512);
  expect(places.at(-1), "KiB for one client more").toBe(0);
});

test("what is free again fits again, in the place and in the shared half", () => {
  const shares = newShares(usualMemory);
  const free = [MiB, KiB].map((bytes) => shares.take("bob", bytes));

  fill(shares, "bob", MiB);
  fill(shares, "bob", KiB);
  free.forEach((each) => each?.());
  expect([fill(shares, "bob", MiB) / MiB, fill(shares, "bob", KiB) / KiB]).toEqual([1, 1]);
});

test("numbers with which an edit of 1 MiB never fits are refused", () => {
  expect(() => memoryOf({ sharedBytes: MiB })).toThrow(RangeError);
  expect(() => memoryOf({ connections: 0 })).toThrow(RangeError);
  expect(() => memoryOf({ placeBytes: -1 })).toThrow(RangeError);
  expect(() => memoryOf({ keptPieceBytes: Number.NaN })).toThrow(RangeError);
  expect(() => memoryOf({ connections: 513 })).toThrow(RangeError);
  expect(() => memoryOf({ sharedBytes: Number.POSITIVE_INFINITY })).toThrow(RangeError);
  expect(memoryOf({ connections: 3 })).toEqual({ ...usualMemory, connections: 3 });
});
