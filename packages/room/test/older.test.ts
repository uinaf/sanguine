import { setImmediate } from "node:timers/promises";

import { expect, test } from "vite-plus/test";

import { eachEntryBytes } from "../src/budget.ts";
import { newOlder } from "../src/older.ts";

function openOlder(count: number, keptBytes: number) {
  const reads: Array<number> = [];

  const older = newOlder(
    async (after) => {
      reads.push(after);

      return Array.from({ length: count }, () => new Uint8Array(100));
    },
    () => {},
    keptBytes,
  );

  const get = async (position: number) => {
    older.at(position);
    await setImmediate();

    return older.at(position)?.length;
  };

  return { reads, get };
}

const each = 100 + eachEntryBytes;

test.each([
  ["large pages", 10, 2],
  ["small pages", 2, 10],
])("%s of older entries stay up to the same number of bytes", async (_, count, stay) => {
  const { reads, get } = openOlder(count, 20 * each);

  for (let page = 0; page <= stay; page += 1) {
    expect(await get(page * count + 1)).toBe(100);
  }

  const before = reads.length;

  expect(before).toBe(stay + 1);

  for (let page = 1; page <= stay; page += 1) {
    await get(page * count + 1);
  }

  expect(reads, "the newest are still there").toHaveLength(before);
  await get(1);
  expect(reads, "the first one had to go").toHaveLength(before + 1);
});

test("one page that is larger than all that may stay is still there for its reader", async () => {
  const { reads, get } = openOlder(10, 0);

  expect(await get(1)).toBe(100);
  expect(await get(10)).toBe(100);
  expect(reads).toEqual([0]);
});
