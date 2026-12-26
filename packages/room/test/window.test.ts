import { ReconnectReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  asks,
  create,
  edit,
  endRun,
  remove,
  set,
  startRun,
  undoRun,
} from "../../core/test/words.ts";
import {
  dragBytes,
  dragsMs,
  leastMessageBytes,
  usualMemory,
  openEdits,
  pieceBytes,
  silenceMs,
  leastWindowBytes,
  usualWindows,
} from "../src/budget.ts";
import {
  becomes,
  hears,
  joined,
  newTab,
  openWorld,
  settle,
  type Tab,
  type World,
} from "./harness.ts";
import type { Host } from "../src/rooms.ts";
import { passes } from "./people.ts";

const { bytes: windowBytes, openingBytes, openingPlaces } = usualWindows;
const text = "x".repeat(50_000);
const partsOfLarge = Math.ceil((4 * text.length) / pieceBytes);

const large = (name: string, objectId = "large", author = "bot") =>
  edit(name, author, [create(objectId, { a: text, b: text, c: text, d: text })]);

const larger = (index: number): ReadonlyArray<number> => (index === 0 ? [1] : [1, 2]);

const stop = (number: number) => asks(`A${number}/x`, "ann", endRun(1, "stopped"));

const move = (number: number) => edit(`A${number}/x`, "ann", [set("card", "x", number)]);

const partsIn = ({ heard }: Tab): Array<string> => heard.filter((line) => line.includes(" of 2"));

async function behind(changed?: Partial<Host>): Promise<{ here: World; ann: Tab; bot: Tab }> {
  const here = openWorld(changed);
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(ann, "A1 saved");
  await hears(bot, "entry 1 is A1");
  ann.isDeaf(true);
  bot.edit(large("B1/x"));
  await hears(bot, "B1 saved");

  return { here, ann, bot };
}

async function fills(here: World): Promise<Array<Tab>> {
  const writers: Array<Tab> = [];

  for (const name of "VWXYZ") {
    const writer = await joined(here, name, { author: `person-${name}` });

    writer.edit(large(`${name}1/x`, `large ${name}`, `person-${name}`));
    await hears(writer, `${name}1 saved`);
    writers.push(writer);
  }

  return writers;
}

function opens(here: World): Tab {
  const tab = newTab(here);

  tab.isDeaf(true);
  tab.say({
    case: "hello",
    value: {
      protocol: 6,
      clientId: "",
      historyId: "",
      position: 0,
      pass: "",
      page: new Uint8Array(16),
    },
  });

  return tab;
}

function readsOn(tab: Tab, from = 0): void {
  tab.isDeaf(false);

  for (const bytes of tab.marks.slice(from)) {
    tab.say({ case: "mark", value: { bytes } });
  }
}

test("a reader that reads nothing gets one window and no more, and the others go on", async () => {
  const { here, ann } = await behind();

  await fills(here);
  expect(partsIn(ann).length, "the parts of one window").toBe(3);
  expect(Math.max(ann.bytes(), windowBytes), "bytes on their way").toBe(windowBytes);
  readsOn(ann);
  await becomes(() => new Set(partsIn(ann)).size, 6 * partsOfLarge);
  expect(partsIn(ann).length, "each part once").toBe(6 * partsOfLarge);
});

test("saved goes ahead of the entries that wait, and refused comes after what it saw", async () => {
  const { ann } = await behind();

  ann.edit(move(2));
  await hears(ann, "A2 saved");
  ann.edit(edit("A3/x", "ann", [remove("none")]));
  await settle();
  expect(partsIn(ann).length, "the parts before saved").toBe(3);
  expect(ann.heard, "it waits").not.toContain("A3 refused objectMissing");
  readsOn(ann);
  await hears(ann, "A3 refused objectMissing");
  expect(ann.heard.slice(-3)).toEqual([
    expect.stringMatching(/^entry 2, 196608 to/u),
    "entry 3 is A2",
    "A3 refused objectMissing",
  ]);
});

test("the room decides 64 edits ahead of a page that confirms no answer", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(ann, "A1 saved");
  ann.isDeaf(true);

  for (let number = 2; number <= 1000; number += 1) {
    ann.edit(move(number));
  }

  await hears(ann, `A${openEdits} saved`);
  await settle();
  expect(ann.savedAt.length, "the answers that nobody confirmed").toBe(openEdits);
  readsOn(ann);
  await hears(ann, "A1000 saved");
  expect(ann.savedAt, "each edit once, and in order").toEqual(
    Array.from({ length: 1000 }, (_, index) => `A${index + 1} at ${index + 1}`),
  );
});

test("a stop ends the run at once, while 64 edits have no confirmation and more wait", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const agent = await joined(here, "B", { author: "planner for ann" });

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(ann, "A1 saved");
  agent.edit(asks("B1/x", "planner 0/ann", startRun()));
  await hears(ann, "entry 2 is B1");
  await settle();
  ann.isDeaf(true);

  const confirmed = ann.marks.length;

  for (let number = 2; number <= 100; number += 1) {
    ann.edit(move(number));
  }

  await becomes(() => ann.savedAt.length, openEdits);
  ann.edit(asks("A101/x", "ann", undoRun(2)));
  ann.edit(asks("A102/x", "ann", endRun(2, "stopped")));
  await hears(ann, "A102 saved");
  expect(ann.savedAt.length, "nothing else passes").toBe(openEdits + 1);
  readsOn(ann, confirmed);
  await hears(ann, "A101 saved");
  expect(
    ann.savedAt.filter((line) => !line.startsWith("A102")).map((line) => line.split(" ")[0]),
  ).toEqual(Array.from({ length: 101 }, (_, index) => `A${index + 1}`));
});

test("a stop that found no place goes before the edits that wait", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  ann.isDeaf(true);
  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));

  for (let number = 2; number <= 80; number += 1) {
    ann.edit(move(number));
  }

  await hears(ann, `A${openEdits} saved`);

  for (const number of [81, 82, 83, 84, 85]) {
    ann.edit(stop(number));
  }

  await settle();

  const refusals = () => ann.heard.filter((line) => line.includes("refused"));

  expect(refusals(), "four have a place").toHaveLength(4);
  readsOn(ann);
  await hears(ann, "A80 saved");

  const [fifth] = refusals().slice(-1);
  const first = ann.heard.indexOf(`A${openEdits + 1} saved`);

  expect(refusals()).toHaveLength(5);
  expect(ann.heard.indexOf(fifth ?? ""), "before the edits").toBeLessThan(first);
});

test("large edits that wait for the page, or for their turn and then for their author, take their place once", async () => {
  const here = openWorld();
  const words = "t".repeat(65_536);
  const tabs: Array<{ tab: Tab; name: string; confirmed: number }> = [];

  for (const [index, name] of "ABCDEFGHI".split("").entries()) {
    const author = `person-${index}`;
    const tab = await joined(here, name, { author });
    const moves = Array.from({ length: openEdits - 1 }, (_, at) => set(name, "x", at));

    tab.edit(edit(`${name}1/x`, author, [create(name, { x: 0 })]));
    await hears(tab, `${name}1 saved`);
    await settle();
    tab.isDeaf(true);

    const confirmed = tab.marks.length;

    for (const [at, change] of moves.entries()) {
      tab.edit(edit(`${name}${at + 2}/x`, author, [change]));
    }

    await hears(tab, `${name}${openEdits} saved`);
    tabs.push({ tab, name, confirmed });
  }

  for (const [index, { tab, name }] of tabs.entries()) {
    for (const more of larger(index)) {
      const cards = Array.from({ length: 15 }, (_, at) =>
        create(`${name}${more}-${at}`, { text: words }),
      );

      tab.edit(edit(`${name}${openEdits + more}/x`, `person-${index}`, cards));
    }
  }

  await settle();

  for (const { tab } of tabs) {
    expect(tab.savedAt.length, "the answers that nobody confirmed").toBe(openEdits);
  }

  for (const { tab, confirmed } of tabs) {
    readsOn(tab, confirmed);
  }

  await settle();
  await passes(here, 60_000);

  for (const [index, { tab }] of tabs.entries()) {
    expect(tab.savedAt.length, "17 edits of 1 MiB").toBe(openEdits + larger(index).length);
  }
});

test("one answer to a ping waits, and later pings get no other", async () => {
  const { here, ann } = await behind();

  for (let time = 0; time < 1000; time += 1) {
    ann.say({ case: "ping", value: {} });
  }

  const pongs = (): number => ann.heard.filter((line) => line === "pong").length;

  expect(Math.max(pongs() * leastMessageBytes, pieceBytes), "the pongs fit beside the parts").toBe(
    pieceBytes,
  );

  const before = pongs();

  readsOn(ann);
  await becomes(pongs, before + 1);
  expect(here.rooms.state("canvas")).toBe("serving");
});

test("a mark goes out after 32 small answers", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  const refuse = async (from: number, to: number): Promise<void> => {
    for (let number = from; number <= to; number += 1) {
      ann.edit(edit(`A${number}/x`, "ann", [set("missing", "x", number)]));
    }

    await hears(ann, `A${to} refused objectMissing`);
  };

  await refuse(1, 31);
  expect(ann.marks, "after 31").toEqual([]);
  await refuse(32, 32);
  expect(ann.marks, "after 32").toHaveLength(1);
});

test.each<[string, (ann: Tab, other: Tab) => Uint8Array | undefined]>([
  ["guesses a mark", () => new Uint8Array(8)],
  ["sends back the mark of its other tab", (_, other) => other.marks[0]],
  [
    "sends a mark back twice",
    (ann) => {
      const [bytes = new Uint8Array(8)] = ann.marks;

      ann.say({ case: "mark", value: { bytes } });

      return bytes;
    },
  ],
])("a page that %s loses its connection", async (_, choose) => {
  const { here, ann, bot } = await behind();
  const other = await joined(here, "C", { position: 1 });

  expect(ann.marks.length, "marks on their way").toBeGreaterThan(0);
  expect(other.marks.length, "marks of the other tab").toBeGreaterThan(0);
  ann.say({ case: "mark", value: { bytes: choose(ann, other) ?? new Uint8Array(8) } });
  expect(ann.connection()).toBe("closed");
  expect(bot.connection()).toBe("open");
});

test("a page that sends no mark back for 10 seconds is gone, and one that sends them stays", async () => {
  const { here, ann, bot } = await behind();

  here.clock.pass(silenceMs - 1);
  await settle();
  ann.say({ case: "mark", value: { bytes: ann.marks[0] ?? new Uint8Array(8) } });
  await settle();
  here.clock.pass(silenceMs - 1);
  await settle();
  expect(ann.connection(), "it made progress").toBe("open");
  here.clock.pass(1);
  await becomes(ann.connection, "closed");
  expect(ann.reason()).toBe(ReconnectReason.tooSlow);
  expect(bot.connection()).toBe("open");
  expect(here.clock.sleeping(), "a quiet canvas has no clock").toEqual([]);
});

test("a room that lost its claim sends no other part", async () => {
  const { here, ann, bot } = await behind();
  const parts = partsIn(ann).length;

  here.answer(async () => ({ tag: "fenced", fence: 2 }));
  bot.edit(edit("B2/x", "bot", [create("late")]));
  await becomes(ann.connection, "closed");
  readsOn(ann);
  await settle();
  expect(partsIn(ann).length).toBe(parts);
  expect(ann.heard.at(-1)).toBe("reconnect");
});

test("readers that are behind at the same place share their bytes", async () => {
  const { here, ann } = await behind();
  const late = await joined(here, "C", { position: 1 });

  await becomes(() => partsIn(late).length, partsOfLarge);
  readsOn(ann);
  await becomes(() => partsIn(ann).length, partsOfLarge);

  const shared = ann.blocks.filter((block) => late.blocks.includes(block));

  expect(shared.length, "parts that both got").toBe(partsOfLarge);
});

test("a reader that is behind does not keep the server busy", async () => {
  const { here, ann, bot } = await behind();

  await fills(here);
  bot.leaves();

  const late = opens(here);

  await hears(late, "entry 1 is A1");
  ann.leaves();
  await settle();
  expect(partsIn(late).length, "it still waits").toBeLessThan(6 * partsOfLarge);
});

test("a page that opens gets a larger window, and the usual one when it has everything", async () => {
  const { here } = await behind();
  const [writer = expect.fail()] = await fills(here);
  const late = opens(here);

  await settle();
  expect(Math.max(late.bytes(), openingBytes), "the most").toBe(openingBytes);
  expect(late.bytes(), "more than half of it").toBeGreaterThan(openingBytes / 2);
  readsOn(late);
  await becomes(() => partsIn(late).length, 6 * partsOfLarge);
  await settle();
  late.isDeaf(true);

  const before = late.bytes();

  writer.edit(large("V2/x", "one more", "person-V"));
  await hears(writer, "V2 saved");
  expect(partsIn(late).length, "it got something").toBeGreaterThan(6 * partsOfLarge);
  expect(Math.max(late.bytes() - before, windowBytes), "one window").toBe(windowBytes);
});

test("16 pages have the larger window at once, and the others open more slowly", async () => {
  const { here } = await behind();

  await fills(here);

  const first = Array.from({ length: openingPlaces }, () => opens(here));

  await settle();

  const next = opens(here);

  await settle();

  for (const tab of first) {
    expect(tab.bytes(), "the larger one").toBeGreaterThan(openingBytes / 2);
  }

  expect(Math.max(next.bytes(), windowBytes), "the usual one").toBe(windowBytes);
  first[0]?.leaves();

  const confirmed = next.bytes();
  const [mark = expect.fail()] = next.marks;

  next.say({ case: "mark", value: { bytes: mark } });
  await settle();
  expect(next.bytes() - confirmed, "it takes the free one").toBeGreaterThan(openingBytes / 2);
  readsOn(next, 1);
  await becomes(() => partsIn(next).length, 6 * partsOfLarge);
});

test("the 513th person hears that the canvas is full, and one of the others can come back", async () => {
  const here = openWorld();

  for (let index = 0; index < usualMemory.connections; index += 1) {
    await joined(here, `P${index}`);
  }

  const more = newTab(here);

  more.say({
    case: "hello",
    value: {
      protocol: 6,
      clientId: "",
      historyId: "",
      position: 0,
      pass: "",
      page: new Uint8Array(16),
    },
  });
  await becomes(more.connection, "closed");
  expect(more.reason()).toBe(ReconnectReason.full);
  await joined(here, "P7");
});

test("no more than 512 connections wait for their hello, and none for more than 10 seconds", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const silent = Array.from({ length: usualMemory.connections }, () => newTab(here));

  await settle();

  const more = newTab(here);

  await becomes(more.connection, "closed");
  expect(more.reason()).toBe(ReconnectReason.full);
  here.clock.pass(silenceMs);
  await becomes(() => silent.filter((tab) => tab.connection() === "open").length, 0);
  expect(ann.connection()).toBe("open");
  await joined(here, "B");
});

test("a reader that is behind gets no drags, and first hears that the old ones are over", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  const drag = (x: number): void => {
    const value = { kind: { case: "whole", value: x } } as const;

    bot.say({
      case: "drag",
      value: { objectId: "card", fields: [{ name: "x", value }], nextEdit: bot.nextEdit() },
    });
  };

  const round = async (): Promise<void> => {
    await becomes(() => here.clock.sleeping().includes(dragsMs), true);
    here.clock.pass(dragsMs);
    await settle();
  };

  drag(1);
  ann.isDeaf(true);
  bot.edit(large("B1/x"));
  await hears(bot, "B1 saved");
  drag(2);
  await round();
  readsOn(ann);
  await hears(ann, "dragsOver");
  drag(3);
  await round();
  expect(ann.heard.filter((line) => /drag/u.test(line))).toEqual([
    "B drags card to 1",
    "dragsOver",
    "B drags card to 3",
  ]);
});

test("a page that confirms nothing gets drags only while an entry still fits behind them", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];
  const value = { kind: { case: "text", value: "x".repeat(dragBytes - 200) } } as const;
  const drags = () => ann.heard.filter((line) => /drag/u.test(line)).length;

  ann.isDeaf(true);

  for (let turn = 0; turn < 9; turn += 1) {
    bot.say({
      case: "drag",
      value: { objectId: "card", fields: [{ name: "x", value }], nextEdit: 1 },
    });
    await becomes(() => here.clock.sleeping().includes(dragsMs), true);
    here.clock.pass(dragsMs);
    await settle();
  }

  expect(drags(), "drags without a confirmation").toBe(2);
  bot.edit(edit("B1/x", "bot", [create("card", { title: "x".repeat(pieceBytes - 300) })]));
  await hears(ann, "entry 1 is B1");
});

test("40 pages open at once and all get the whole log, and those without a place only wait longer", async () => {
  const { here } = await behind();

  await fills(here);

  const pages = Array.from({ length: 40 }, () => opens(here));

  await settle();

  const large = pages.filter((tab) => tab.bytes() > openingBytes / 2);
  const usual = pages.filter((tab) => tab.bytes() <= windowBytes);

  expect([large.length, usual.length]).toEqual([openingPlaces, 40 - openingPlaces]);

  for (const page of pages) {
    readsOn(page);
  }

  await becomes(
    () => pages.map((page) => partsIn(page).length),
    pages.map(() => 6 * partsOfLarge),
  );

  for (const page of pages) {
    expect(new Set(partsIn(page)).size, "each part once").toBe(6 * partsOfLarge);
    expect(page.connection()).toBe("open");
  }
});

test("a page that stops reading while it holds a place gives it back after 10 seconds", async () => {
  const { here } = await behind();

  await fills(here);

  const silent = Array.from({ length: openingPlaces }, () => opens(here));

  await settle();
  expect(silent.every((tab) => tab.bytes() > openingBytes / 2)).toBe(true);
  here.clock.pass(silenceMs);
  await becomes(() => silent.every((tab) => tab.connection() === "closed"), true);

  const next = Array.from({ length: openingPlaces }, () => opens(here));

  await settle();
  expect(next.every((tab) => tab.bytes() > openingBytes / 2)).toBe(true);
});

test("a host can give its own numbers, and hears at once when a window is too small", async () => {
  const chosen = { bytes: leastWindowBytes, openingBytes: 100_000, openingPlaces: 1 };
  const { here } = await behind({ windows: chosen });

  await fills(here);

  const pages = [opens(here), opens(here)];

  await settle();

  const [first = 0, second = 0] = pages.map((page) => page.bytes());

  expect(first).toBeGreaterThan(50_000);
  expect(first).toBeLessThanOrEqual(chosen.openingBytes);
  expect(second).toBeLessThanOrEqual(chosen.bytes);

  for (const page of pages) {
    readsOn(page);
  }

  await becomes(() => pages.map((page) => partsIn(page).length), [150, 150]);
  expect(() => openWorld({ windows: { bytes: leastWindowBytes - 1 } })).toThrow(RangeError);
  expect(() => openWorld({ windows: { openingBytes: 1000 } })).toThrow(RangeError);
});
