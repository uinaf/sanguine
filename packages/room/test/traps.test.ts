import type { Edit } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { edit, remove } from "../../core/test/words.ts";
import { blame, hold, nameOf, newTraps } from "../src/traps.ts";
import { settle } from "./harness.ts";

const editOf = (index: number): Edit => ({
  ...edit("A1/x", "ann", [remove("none")]).edit,
  clientId: `client ${index}`,
});

const groupOf = (index: number): Array<Edit> =>
  Array.from({ length: 256 }, (_, at) => editOf(index * 256 + at));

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

  for (let index = 0; index < 6; index += 1) {
    blame(traps, groupOf(index));
  }

  expect(traps.alone.size).toBe(1000);
  expect(
    groupOf(5).every((each) => traps.alone.has(nameOf(each))),
    "the whole newest group",
  ).toBe(true);
});

test("the end of a forgotten minute does not end a newer one of the same client", async () => {
  const minutes: Array<() => void> = [];

  const traps = newTraps(
    () =>
      new Promise((resolve) => {
        minutes.push(resolve);
      }),
  );

  const waiting = () =>
    ["client 0", "client 1000"].filter((clientId) => traps.blocked.has(clientId));

  for (let index = 0; index <= 1000; index += 1) {
    blame(traps, [editOf(index)]);
  }

  expect(waiting(), "the first one is forgotten early").toEqual(["client 1000"]);
  blame(traps, [editOf(0)]);
  minutes[0]?.();
  await settle();
  expect(waiting(), "after its first minute").toEqual(["client 0", "client 1000"]);
  minutes[1001]?.();
  await settle();
  expect(waiting(), "after its second minute").toEqual(["client 1000"]);
});

test("a canvas remembers only the newest 1,000 edits that are held", () => {
  const traps = newTraps(minuteThatLasts);

  for (let index = 1; index <= 1500; index += 1) {
    hold(traps, "ann", editOf(index));
  }

  expect(traps.held.size).toBe(1000);
  expect([500, 501, 1500].map((index) => traps.held.has(nameOf(editOf(index))))).toEqual([
    false,
    true,
    true,
  ]);
  expect(traps.heldBy.size).toBe(1);
});
