import { expect, test } from "vite-plus/test";

import { create, edit, set } from "../../core/test/words.ts";
import {
  dragBytes,
  dragObjects,
  dragRoomBytes,
  dragsMs,
  leastMessageBytes,
} from "../src/budget.ts";
import {
  becomes,
  eventually,
  hears,
  joined,
  openWorld,
  type Tab,
  type World,
  newClock,
} from "./harness.ts";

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
  expect(bot.heard.slice(4), "nothing is new in this round").toEqual([]);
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

const objectsIn = (heard: Array<string>): Array<string> =>
  heard.splice(0).map((line) => line.split(" ").slice(1, 3).join(" "));

const showLarge = (tab: Tab, objectId: string, length: number): void => {
  tab.say({
    case: "drag",
    value: {
      objectId,
      fields: [{ name: "x", value: { kind: { case: "text", value: "x".repeat(length) } } }],
    },
  });
};

test("what does not fit in a round goes out in the next one, and no object waits for ever", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const large = dragBytes / 4;

  showLarge(ann, "first", large);
  objectsIn(bot.heard);

  for (const objectId of ["a", "b", "a", "b", "c", "d", "e"]) {
    showLarge(ann, objectId, large);
  }

  await round(here);
  expect(objectsIn(bot.heard)).toEqual(["drags a", "drags b", "drags c"]);
  showLarge(ann, "a", large);
  await round(here);
  expect(objectsIn(bot.heard)).toEqual(["drags d", "drags e", "drags a"]);
  showLarge(ann, "a", dragBytes);
  await round(here);
  expect(objectsIn(bot.heard), "one that never fits is not shown").toEqual([]);
});

test("with many readers, one client sends less to each of them", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const readers = [];

  for (let index = 0; index < 64; index += 1) {
    readers.push(await joined(here, `B${index}`, { author: "bot" }));
  }

  const [bot] = readers;
  const large = dragRoomBytes / readers.length / 4;

  showLarge(ann, "first", large);

  for (const objectId of ["a", "b", "c", "d"]) {
    showLarge(ann, objectId, large);
  }

  await round(here);
  expect(objectsIn(bot?.heard ?? []).slice(1)).toEqual([
    "drags first",
    "drags a",
    "drags b",
    "drags c",
  ]);
});

test("who saw a drag hears its end, also when the drop comes in the same round", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  ann.edit(card);
  await hears(ann, "A1 saved");
  drag(ann, "card", 1, 2);
  ends(ann, "card");
  ann.edit(edit("A2/x", "ann", [set("card", "x", 3)]));
  await hears(ann, "A2 saved");
  await round(here);
  expect(bot.heard.slice(2)).toEqual([
    "A drags card to 1",
    "entry 2 is A2",
    "A ends its drag of card",
  ]);
});

test("the end of a drag waits for one round, and the entry of its drop comes first on a quick disk", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  ann.edit(card);
  await hears(ann, "A1 saved");
  drag(ann, "card", 1);
  await round(here);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 3)]));
  ends(ann, "card");
  await hears(ann, "A2 saved");
  await round(here);
  expect(bot.heard.slice(3)).toEqual(["entry 2 is A2", "A ends its drag of card"]);
});

test("who saw a drag hears its end, also when the round is full", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  drag(ann, "card", 1);
  objectsIn(bot.heard);

  for (const objectId of ["a", "b", "c", "d"]) {
    showLarge(ann, objectId, dragBytes / 4);
  }

  ends(ann, "card");
  await round(here);
  expect(objectsIn(bot.heard)).toEqual(["ends its", "drags a", "drags b", "drags c"]);
});

test("who saw a drag hears its end, also when the page lets go after a drop", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  drag(ann, "card", 1, 2);
  ann.edit(card);
  await hears(ann, "A1 saved");
  await round(here);
  ends(ann, "card");
  await round(here);
  expect(bot.heard.slice(1)).toEqual([
    "A drags card to 1",
    "entry 1 is A1",
    "A ends its drag of card",
  ]);
});

test("the drags of a page that leaves end, also when nothing moved for a while", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  drag(ann, "card", 1);
  await round(here);
  expect(here.clock.sleeping(), "no round is planned").toEqual([]);
  ann.leaves();
  await round(here);
  expect(bot.heard.slice(1)).toEqual(["A drags card to 1", "A ends its drag of card"]);
});

test("the end of a drag does not wait for a refusal that the room holds back", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  here.confirm(() => new Promise(() => {}));
  drag(ann, "card", 1);
  ann.edit(edit("A1/x", "ann", [set("card", "x", 2)]));
  await becomes(here.questions, 1);
  ann.leaves();
  await round(here);
  expect(bot.heard.slice(1)).toEqual(["A drags card to 1", "A ends its drag of card"]);
});

test("an edit takes out the places of all its objects", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  drag(ann, "first", 1);
  drag(ann, "one", 1);
  drag(ann, "two", 1);
  ann.edit(edit("A1/x", "ann", [create("one", { x: 2 }), create("two", { x: 2 })]));
  await hears(ann, "A1 saved");
  await round(here);
  expect(bot.heard.slice(1)).toEqual(["A drags first to 1", "entry 1 is A1"]);
});

test("a drag that is too large for the room changes nothing", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B0", { author: "bot" })];

  for (let index = 1; index < 64; index += 1) {
    await joined(here, `B${index}`, { author: "bot" });
  }

  drag(ann, "card", 1, 2);
  showLarge(ann, "card", dragBytes);
  showLarge(ann, "other", dragRoomBytes / 64);
  await round(here);
  expect(bot.heard.slice(1)).toEqual(["A drags card to 1", "A drags card to 2"]);
  expect(here.clock.sleeping().length, "one more round").toBe(1);
  await round(here);
  expect(here.clock.sleeping(), "nothing waits for ever").toEqual([]);
});

test("small drags and their ends share one limit, and no end is lost", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B0", { author: "bot" })];

  for (let index = 1; index < 64; index += 1) {
    await joined(here, `B${index}`, { author: "bot" });
  }

  const fit = Math.floor(dragRoomBytes / 64 / leastMessageBytes);
  const names = Array.from({ length: fit + 9 }, (_, index) => `card${index}`);

  for (const name of names) {
    drag(ann, name, 1);
  }

  expect(objectsIn(bot.heard).slice(1), "the first one at once").toEqual(["drags card0"]);
  await round(here);
  expect(objectsIn(bot.heard).length, "places in a full round").toBe(fit);
  await round(here);
  expect(objectsIn(bot.heard).length, "the other places").toBe(8);
  ann.leaves();
  await round(here);
  expect(objectsIn(bot.heard).length, "ends in a full round").toBe(fit);
  await round(here);
  expect(objectsIn(bot.heard).length, "the other ends").toBe(9);
});

test("long ends do not go past the limit either", async () => {
  const here = openWorld();
  const author = "a".repeat(64);
  const [ann, bot] = [await joined(here, "A".repeat(64), { author }), await joined(here, "B")];
  const names = Array.from({ length: dragObjects }, (_, index) => `${index}`.padEnd(64, "x"));

  for (const name of names) {
    drag(ann, name, 1);
  }

  await round(here);
  await round(here);
  expect(objectsIn(bot.heard).length, "the welcome and each drag").toBe(1 + dragObjects);

  const before = bot.bytes();

  ann.leaves();
  await round(here);

  const inOneRound = bot.bytes() - before;

  await round(here);
  expect(bot.heard.length, "every end").toBe(dragObjects);
  expect(Math.max(inOneRound, dragBytes), "the bytes of one round").toBe(dragBytes);
  expect(Math.min(inOneRound, dragBytes / 2), "the round is used").toBe(dragBytes / 2);
});

test("a drag that nobody saw has no end", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  drag(ann, "card", 1);

  const bot = await joined(here, "B", { author: "bot" });

  ann.leaves();
  await round(here);
  expect(bot.heard).toEqual(["welcome bot as B at 0"]);
});

test("after a round that failed, the next drag moves again", async () => {
  const clock = newClock();
  let isBroken = false;

  const here = openWorld({
    clock: {
      now: () => 1,
      sleep: async (ms, stopped) => {
        if (isBroken) {
          isBroken = false;
          throw new Error("planted");
        }

        await clock.sleep(ms, stopped);
      },
    },
  });

  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  isBroken = true;
  drag(ann, "card", 1);
  await becomes(() => here.problems.map(({ error }) => error.message), ["a round of drags failed"]);
  drag(ann, "card", 2);
  expect(bot.heard.slice(1)).toEqual(["A drags card to 1", "A drags card to 2"]);
});

test("the drags of a page that leaves end", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  drag(ann, "card", 1, 2);
  drag(ann, "other", 7);
  ann.leaves();
  await round(here);
  expect(bot.heard.slice(1)).toEqual(["A drags card to 1", "A ends its drag of card"]);
});

test("one client moves a limited number of objects, and dropped ones make room", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const names = Array.from({ length: dragObjects }, (_, index) => `card${index}`);

  for (let time = 0; time < 5000; time += 1) {
    ends(ann, `never seen ${time}`);
  }

  for (const name of [...names, "one more"]) {
    drag(ann, name, 1);
  }

  await round(here);
  await round(here);
  expect(objectsIn(bot.heard).slice(1)).toEqual(names.map((name) => `drags ${name}`));
  ann.edit(edit("A1/x", "ann", [create("card0", { x: 0 })]));
  await hears(ann, "A1 saved");
  drag(ann, "one more", 2);
  await round(here);
  drag(ann, "one more", 3);
  await round(here);
  expect(bot.heard).toEqual(["entry 1 is A1", "A ends its drag of card0", "A drags one more to 3"]);
});
