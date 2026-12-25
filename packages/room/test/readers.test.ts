import { expect, test } from "vite-plus/test";

import { create, edit, set } from "../../core/test/words.ts";
import { dragBytes, dragsMs } from "../src/budget.ts";
import { becomes, eventually, hears, joined, openWorld, type Tab, type World } from "./harness.ts";

const card = edit("A1/x", "ann", [create("card", { x: 0 })]);

const drag = (tab: Tab, objectId: string, ...places: Array<number>): void => {
  for (const x of places) {
    tab.say({
      case: "drag",
      value: { objectId, fields: [{ name: "x", value: { kind: { case: "whole", value: x } } }] },
    });
  }
};

const ends = (tab: Tab, objectId: string): void => {
  tab.say({ case: "drag", value: { objectId, fields: [] } });
};

async function round({ clock }: World): Promise<void> {
  await eventually("the room waits for its next round", () => clock.sleeping().includes(dragsMs));
  clock.pass(dragsMs);
  await new Promise(setImmediate);
}

test("others see where a drag begins at once, and then only its newest place", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  drag(ann, "card", 1, 2, 3);
  drag(ann, "other", 7, 8);
  expect(bot.heard.slice(1)).toEqual(["A drags card to 1"]);
  await round(here);
  expect(bot.heard.slice(2)).toEqual(["A drags card to 3", "A drags other to 8"]);
  await round(here);
  expect(here.clock.sleeping(), "a room without a drag does not wake up").toEqual([]);
  drag(ann, "card", 4);
  expect(bot.heard.slice(4)).toEqual(["A drags card to 4"]);
  expect(ann.heard, "nobody hears of the own drag").toEqual(["welcome ann as A at 0"]);
});

test("the end of a drag is its newest place, also when the page leaves", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  drag(ann, "card", 1, 2);
  ends(ann, "card");
  ann.leaves();
  await round(here);
  expect(bot.heard.slice(1)).toEqual(["A drags card to 1", "A ends its drag of card"]);
});

test("a drag never comes after the entry of its drop", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  ann.edit(card);
  await hears(ann, "A1 saved");
  drag(ann, "card", 1, 2);
  drag(ann, "other", 7);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 3)]));
  await hears(ann, "A2 saved");
  await round(here);
  expect(bot.heard.slice(1)).toEqual([
    "entry 1 is A1",
    "A drags card to 1",
    "entry 2 is A2",
    "A drags other to 7",
  ]);
});

test("two people who drag the same object are both seen", async () => {
  const here = openWorld();

  const [ann, bot, cem] = [
    await joined(here, "A"),
    await joined(here, "B", { author: "bot" }),
    await joined(here, "C", { author: "cem" }),
  ];

  drag(ann, "card", 1, 2);
  drag(bot, "card", 5, 6);
  await round(here);
  expect(cem.heard.slice(1)).toEqual([
    "A drags card to 1",
    "A drags card to 2",
    "B drags card to 6",
  ]);
});

test("all readers of one message get the same bytes, encoded once", async () => {
  const here = openWorld();
  const tabs = [await joined(here, "A"), await joined(here, "B"), await joined(here, "C")];
  const [ann] = tabs;
  const counts = () => tabs.map(({ blocks }) => blocks.length);
  const different = () => new Set(tabs.flatMap(({ blocks }) => blocks)).size;

  expect([counts(), different()], "each welcome is another message").toEqual([[1, 1, 1], 3]);
  ann?.edit(card);
  await becomes(counts, [3, 2, 2]);
  expect(different() - 3, "one message with the entry for all, and one answer").toBe(2);

  if (ann !== undefined) {
    drag(ann, "card", 1);
  }

  expect(counts()).toEqual([3, 3, 3]);
  expect(different() - 5, "one message with the drag for all").toBe(1);
});

test("one client cannot fill a round, and the next one is empty again", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const large = "x".repeat(dragBytes / 4);

  const show = (objectId: string) => {
    ann.say({
      case: "drag",
      value: { objectId, fields: [{ name: "x", value: { kind: { case: "text", value: large } } }] },
    });
  };

  const shown = () => bot.heard.splice(0).map((line) => line.split(" ").slice(0, 3).join(" "));

  show("first");
  shown();

  for (const objectId of ["a", "b", "a", "b", "c", "d", "e"]) {
    show(objectId);
  }

  await round(here);
  expect(shown()).toEqual(["A drags a", "A drags b", "A drags c"]);
  show("e");
  await round(here);
  expect(shown()).toEqual(["A drags e"]);
});
