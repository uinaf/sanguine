import { expect, test } from "vite-plus/test";

import { create, edit, set } from "../../core/test/words.ts";
import {
  dragBytes,
  dragRoomBytes,
  dragsMs,
  leastMessageBytes,
  usualMemory,
} from "../src/budget.ts";
import {
  becomes,
  eventually,
  hears,
  joined,
  openWorld,
  settle,
  type Tab,
  type World,
  newClock,
} from "./harness.ts";

const { dragObjects } = usualMemory;
const card = edit("A1/x", "ann", [create("card", { x: 0 })]);

const drag = (tab: Tab, objectId: string, ...places: Array<number>): void => {
  for (const x of places) {
    tab.say({
      case: "drag",
      value: {
        objectId,
        fields: [{ name: "x", value: { kind: { case: "whole", value: x } } }],
        nextEdit: tab.nextEdit(),
      },
    });
  }
};

const ends = (tab: Tab, objectId: string): void => {
  tab.say({ case: "drag", value: { objectId, fields: [], nextEdit: tab.nextEdit() } });
};

async function round({ clock }: World): Promise<void> {
  await eventually("the room waits for its next round", () => clock.sleeping().includes(dragsMs));
  clock.pass(dragsMs);
  await new Promise(setImmediate);
}

async function rounds(here: World, count: number): Promise<void> {
  for (let done = 0; done < count; done += 1) {
    here.clock.pass(dragsMs);
    await settle();
  }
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

const crowd = 160;

const objectsIn = (heard: Array<string>): Array<string> =>
  heard.splice(0).map((line) => line.split(" ").slice(1, 3).join(" "));

const showLarge = (tab: Tab, objectId: string, length: number): void => {
  tab.say({
    case: "drag",
    value: {
      objectId,
      fields: [{ name: "x", value: { kind: { case: "text", value: "x".repeat(length) } } }],
      nextEdit: tab.nextEdit(),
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

test("places that nobody has seen yet take only what the edits of their client leave free, and no end is lost", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const many = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const large = dragBytes - 512;

  const news = async () => {
    await settle();
    await rounds(here, many.length);

    return objectsIn(bot.heard);
  };

  showLarge(ann, "first", large);
  objectsIn(bot.heard);
  ["first", ...many].forEach((objectId) => showLarge(ann, objectId, large));
  expect(await news(), "4 of 8 KiB fit into 32 KiB").toEqual([
    ...["drags e", "drags f", "drags g", "drags h"],
  ]);

  here.answer(() => new Promise(() => {}));
  many.forEach((objectId) => showLarge(ann, objectId, large));
  ends(ann, "first");
  ann.edit(edit("A1/x", "ann", [create("card", { x: "x".repeat(20_000) })]));
  expect(await news(), "with an edit of 20 KB beside them").toEqual([
    ...["drags a", "ends its", "drags h"],
  ]);
});

test("a burst of drags that waits for its turn takes no place from the drags before it", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const names = Array.from({ length: dragObjects }, (_, index) => `card${index}`);

  names.forEach((name) => showLarge(ann, name, 200));
  await settle();
  await rounds(here, 10);
  expect(objectsIn(bot.heard).slice(1)).toEqual(names.map((name) => `drags ${name}`));
});

test("with many readers, one client sends less to each of them", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const readers = [];

  for (let index = 0; index < crowd - 1; index += 1) {
    readers.push(await joined(here, `B${index}`, { author: "bot" }));
  }

  const [bot] = readers;
  const large = dragRoomBytes / crowd / 4;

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

test("the entry of the drop ends a drag, on whichever side of it the page lets go", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  ann.edit(card);
  await hears(ann, "A1 saved");
  drag(ann, "card", 1, 2);
  ends(ann, "card");
  ann.edit(edit("A2/x", "ann", [set("card", "x", 3)]));
  await hears(ann, "A2 saved");
  await round(here);
  drag(ann, "card", 4);
  ann.edit(edit("A3/x", "ann", [set("card", "x", 5)]));
  ends(ann, "card");
  await hears(ann, "A3 saved");
  await round(here);
  expect(bot.heard.slice(2)).toEqual([
    "A drags card to 1",
    "entry 2 is A2",
    "A drags card to 4",
    "entry 3 is A3",
  ]);
});

test("while the drop is being stored, nobody hears that the drag is over", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const stored = Promise.withResolvers<undefined>();

  ann.edit(card);
  await hears(ann, "A1 saved");
  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  drag(ann, "card", 1);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 3)]));
  ends(ann, "card");
  await round(here);
  ann.leaves();
  await settle();
  expect(bot.heard.slice(2)).toEqual(["A drags card to 1"]);
  stored.resolve(undefined);
  await hears(bot, "entry 2 is A2");
  await settle();
  expect(bot.heard.slice(3)).toEqual(["entry 2 is A2"]);
});

test("a drop that is refused ends the drag, but not before the room has said so", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const confirmed = Promise.withResolvers<undefined>();

  here.confirm(async (really) => {
    await confirmed.promise;

    return really();
  });
  drag(ann, "card", 1);
  await round(here);
  ann.edit(edit("A1/x", "ann", [set("card", "x", 2)]));
  ends(ann, "card");
  await becomes(here.questions, 1);
  await settle();
  expect(bot.heard.slice(1)).toEqual(["A drags card to 1"]);
  confirmed.resolve(undefined);
  await hears(bot, "A ends its drag of card");
});

test("a page that says the end before its drop arrives, or without one, ends the drag", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  drag(ann, "card", 1);
  ann.say({ case: "drag", value: { objectId: "card", fields: [], nextEdit: 2 } });
  await round(here);
  expect(bot.heard.slice(1), "edit 1 is on its way").toEqual(["A drags card to 1"]);
  ann.edit(card);
  await hears(ann, "A1 saved");
  drag(ann, "card", 2);
  ann.say({ case: "drag", value: { objectId: "card", fields: [], nextEdit: 3 } });
  await round(here);
  expect(bot.heard.slice(2)).toEqual(["entry 1 is A1", "A drags card to 2"]);
  ann.leaves();
  await hears(bot, "A ends its drag of card");
});

test("an edit from before the drag does not end it", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  const place = (x: number) =>
    ann.say({
      case: "drag",
      value: {
        objectId: "card",
        fields: [{ name: "x", value: { kind: { case: "whole", value: x } } }],
        nextEdit: 2,
      },
    });

  place(1);
  place(2);
  ann.edit(card);
  await hears(ann, "A1 saved");
  await round(here);
  ends(ann, "card");
  await round(here);
  expect(bot.heard.slice(1)).toEqual([
    "A drags card to 1",
    "entry 1 is A1",
    "A drags card to 2",
    "A ends its drag of card",
  ]);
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

test("a page that lets go long after its drop was saved says nothing new", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  drag(ann, "card", 1, 2);
  ann.edit(card);
  await hears(ann, "A1 saved");
  await round(here);
  ends(ann, "card");
  await settle();
  expect(bot.heard.slice(1)).toEqual(["A drags card to 1", "entry 1 is A1"]);
  expect(here.clock.sleeping(), "no round is planned").toEqual([]);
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

test("the drop of a page that has left still decides how its drag ends", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const confirmed = Promise.withResolvers<undefined>();

  here.confirm(async (really) => {
    await confirmed.promise;

    return really();
  });
  drag(ann, "card", 1);
  ann.edit(edit("A1/x", "ann", [set("card", "x", 2)]));
  await becomes(here.questions, 1);
  ann.leaves();
  await round(here);
  expect(bot.heard.slice(1)).toEqual(["A drags card to 1"]);
  confirmed.resolve(undefined);
  await hears(bot, "A ends its drag of card");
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

  for (let index = 1; index < crowd - 1; index += 1) {
    await joined(here, `B${index}`, { author: "bot" });
  }

  drag(ann, "card", 1, 2);
  showLarge(ann, "card", dragBytes);
  showLarge(ann, "other", dragRoomBytes / crowd);
  await round(here);
  expect(bot.heard.slice(1)).toEqual(["A drags card to 1", "A drags card to 2"]);
  expect(here.clock.sleeping().length, "one more round").toBe(1);
  await round(here);
  expect(here.clock.sleeping(), "nothing waits for ever").toEqual([]);
});

test("small drags and their ends share one limit, and no end is lost", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B0", { author: "bot" })];

  for (let index = 1; index < crowd - 1; index += 1) {
    await joined(here, `B${index}`, { author: "bot" });
  }

  const fit = Math.floor(dragRoomBytes / crowd / leastMessageBytes);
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

  await rounds(here, 5);
  expect(objectsIn(bot.heard).length, "the welcome and each drag").toBe(1 + dragObjects);

  const before = bot.bytes();

  ann.leaves();

  const inOneRound = bot.bytes() - before;

  await rounds(here, 5);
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

test.for([dragObjects, 32])(
  "one client moves %d objects at most, and dropped ones make room",
  async (most) => {
    const here = openWorld({ memory: { dragObjects: most } });
    const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
    const names = Array.from({ length: most }, (_, index) => `card${index}`);

    for (let time = 0; time < 5000; time += 1) {
      ends(ann, `never seen ${time}`);
    }

    for (const name of [...names, "one more"]) {
      drag(ann, name, 1);
    }

    await rounds(here, 5);
    expect(objectsIn(bot.heard).slice(1)).toEqual(names.map((name) => `drags ${name}`));
    ann.edit(edit("A1/x", "ann", [create("card0", { x: 0 })]));
    await hears(ann, "A1 saved");
    drag(ann, "one more", 2);
    await round(here);
    drag(ann, "one more", 3);
    await round(here);
    expect(bot.heard).toEqual(["entry 1 is A1", "A drags one more to 2", "A drags one more to 3"]);
  },
);

test("all drags of a round share one limit, and a person among pages that drag a lot still moves", async () => {
  const here = openWorld();
  const reader = await joined(here, "R", { author: "bot" });
  const ann = await joined(here, "A");
  const busy = [];

  for (let page = 0; page < 10; page += 1) {
    busy.push(await joined(here, `B${page}`, { author: "bot" }));
  }

  reader.heard.length = 0;

  for (let turn = 1; turn <= 20; turn += 1) {
    for (const tab of busy) {
      for (let object = 0; object < dragObjects; object += 1) {
        drag(tab, `card${object}`, turn);
      }
    }

    drag(ann, "mine", turn);

    const before = reader.bytes();

    await round(here);
    expect(reader.bytes() - before, "the bytes of one round").toBeLessThan(dragBytes);
    expect(reader.heard.length, "messages of one round").toBeLessThanOrEqual(
      dragBytes / leastMessageBytes + (turn === 1 ? 1 : 0),
    );
    expect(reader.heard.splice(0), `round ${turn}`).toContain(`A drags mine to ${turn}`);
  }
});

test("more clients than fit into a round take turns, also with a place that fills it", async () => {
  const here = openWorld();
  const reader = await joined(here, "R", { author: "bot" });
  const tabs = [];

  for (let page = 0; page < 40; page += 1) {
    tabs.push(await joined(here, `T${page}`));
  }

  const [ann, ...others] = tabs;
  const seen = new Map<string, number>();

  for (let turn = 0; turn < 12; turn += 1) {
    for (const tab of others) {
      drag(tab, "card", turn);
    }

    if (ann !== undefined) {
      showLarge(ann, "drawing", dragBytes - 200);
    }

    reader.heard.length = 0;
    await round(here);

    for (const line of reader.heard) {
      const [name = ""] = line.split(" ");

      seen.set(name, (seen.get(name) ?? 0) + 1);
    }
  }

  expect(seen.size, "every client was seen").toBe(40);
  expect(Math.min(...seen.values()), "how often the least").toBeGreaterThanOrEqual(3);
});
