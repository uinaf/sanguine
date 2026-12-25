import type { Edit } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { edit, remove } from "../../core/test/words.ts";
import { blame, nameOf, newTraps } from "../src/traps.ts";

const editOf = (index: number): Edit => ({
  ...edit("A1/x", "ann", [remove("none")]).edit,
  clientId: `client ${index}`,
});

const minuteThatLasts = () => new Promise<void>(() => {});

test("a canvas remembers only the newest 1,000 clients whose edit trapped", () => {
  const { taken, blocked, ...others } = newTraps(minuteThatLasts);

  for (let index = 1; index <= 1500; index += 1) {
    blame({ taken, blocked, ...others }, [editOf(index)]);
  }

  expect([taken.size, blocked.size]).toEqual([1000, 1000]);
  expect([500, 501, 1500].map((index) => blocked.has(`client ${index}`))).toEqual([
    false,
    true,
    true,
  ]);
  expect([500, 501, 1500].map((index) => taken.has(`1 client ${index}`))).toEqual([
    false,
    true,
    true,
  ]);
});

test("a canvas remembers only the newest 1,000 edits that trapped together", () => {
  const traps = newTraps(minuteThatLasts);

  const groupOf = (index: number): Array<Edit> =>
    Array.from({ length: 256 }, (_, at) => editOf(index * 256 + at));

  for (let index = 0; index < 6; index += 1) {
    blame(traps, groupOf(index));
  }

  expect(traps.alone.size).toBe(1000);
  expect(
    groupOf(5).every((each) => traps.alone.has(nameOf(each))),
    "the whole newest group",
  ).toBe(true);
});
