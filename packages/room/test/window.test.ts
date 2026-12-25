import { ReconnectReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { create, edit, remove, set } from "../../core/test/words.ts";
import {
  dragsMs,
  leastMessageBytes,
  maxConnections,
  openEdits,
  pieceBytes,
  silenceMs,
  windowBytes,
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

const text = "x".repeat(50_000);
const partsOfLarge = Math.ceil((4 * text.length) / pieceBytes);

const large = (name: string, objectId = "large") =>
  edit(name, "bot", [create(objectId, { a: text, b: text, c: text, d: text })]);

const move = (number: number) => edit(`A${number}/x`, "ann", [set("card", "x", number)]);

const partsIn = ({ heard }: Tab): Array<string> => heard.filter((line) => line.includes(" of 2"));

async function behind(): Promise<{ here: World; ann: Tab; bot: Tab }> {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await joined(here, "B", { author: "bot" })];

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(ann, "A1 saved");
  await hears(bot, "entry 1 is A1");
  ann.isDeaf(true);
  bot.edit(large("B1/x"));
  await hears(bot, "B1 saved");

  return { here, ann, bot };
}

function readsOn(tab: Tab, from = 0): void {
  tab.isDeaf(false);

  for (const bytes of tab.marks.slice(from)) {
    tab.say({ case: "mark", value: { bytes } });
  }
}

test("a reader that reads nothing gets one window and no more, and the others go on", async () => {
  const { ann, bot } = await behind();

  for (let number = 2; number <= 20; number += 1) {
    bot.edit(large(`B${number}/x`, `large ${number}`));
  }

  await hears(bot, "B20 saved");
  expect(partsIn(ann).length, "the parts of one window").toBe(3);
  expect(Math.max(ann.bytes(), windowBytes), "bytes on their way").toBe(windowBytes);
  readsOn(ann);
  await becomes(() => new Set(partsIn(ann)).size, 20 * partsOfLarge);
  expect(partsIn(ann).length, "each part once").toBe(20 * partsOfLarge);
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

test("a large edit that waits for its turn and then for the page takes its place once", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const large17 = Array.from({ length: 17 }, (_, index) => openEdits + index + 1);
  const words = "t".repeat(65_536);

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(ann, "A1 saved");
  ann.isDeaf(true);

  for (let number = 2; number <= openEdits; number += 1) {
    ann.edit(move(number));
  }

  await hears(ann, `A${openEdits} saved`);

  for (const number of large17) {
    const cards = Array.from({ length: 15 }, (_, index) =>
      create(`${number}-${index}`, { text: words }),
    );

    ann.edit(edit(`A${number}/x`, "ann", cards));
  }

  await settle();
  expect(ann.savedAt.length, "the answers that nobody confirmed").toBe(openEdits);
  readsOn(ann);
  await hears(ann, `A${large17.at(-1)} saved`);
  expect(ann.savedAt.length).toBe(openEdits + large17.length);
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
  const late = newTab(here);

  bot.leaves();
  await joined(here, "C", { position: 2 });
  here.clients.set("D", "ann");
  late.isDeaf(true);
  late.say({ case: "hello", value: { protocol: 4, clientId: "D", historyId: "", position: 0 } });
  await hears(late, "entry 1 is A1");
  ann.leaves();
  await settle();
  expect(partsIn(late).length, "the parts of one window").toBe(3);
});

test("the 513th person hears that the canvas is full, and one of the others can come back", async () => {
  const here = openWorld();

  for (let index = 0; index < maxConnections; index += 1) {
    await joined(here, `P${index}`);
  }

  const more = newTab(here);

  more.say({ case: "hello", value: { protocol: 4, clientId: "", historyId: "", position: 0 } });
  await becomes(more.connection, "closed");
  expect(more.reason()).toBe(ReconnectReason.full);
  await joined(here, "P7");
});

test("no more than 512 connections wait for their hello, and none for more than 10 seconds", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const silent = Array.from({ length: maxConnections }, () => newTab(here));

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

    bot.say({ case: "drag", value: { objectId: "card", fields: [{ name: "x", value }] } });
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
