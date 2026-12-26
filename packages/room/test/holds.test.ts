import { LaterReason } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { newHolds as newPageHolds } from "../../client/src/holds.ts";
import { decodeCoreInput } from "../../core/gen/core.ts";
import {
  asks,
  create,
  createAt,
  edit,
  move,
  newCore,
  seenUpTo,
  set,
  startRun,
  undoRun,
} from "../../core/test/words.ts";
import { takes } from "../../testing/src/takes.ts";
import {
  claims,
  clockMarginMs,
  holdMs,
  holdObjects,
  mostHeldObjects,
  openEdits,
  rate,
  releasedMs,
} from "../src/budget.ts";
import { compareBytes } from "../src/holds.ts";
import { openRooms } from "../src/rooms.ts";
import { becomes, hears, joined, openWorld, settle, type Tab, type World } from "./harness.ts";

const toldMs = holdMs - clockMarginMs;

const hold = (tab: Tab, grab: number, ...objectIds: Array<string>): void => {
  tab.say({ case: "hold", value: { grab, objectIds, over: false } });
};

const release = (tab: Tab, grab: number): void => {
  tab.say({ case: "hold", value: { grab, objectIds: [], over: true } });
};

const answersOf = ({ heard }: Tab): Array<string> =>
  heard.filter((line) => /^[A-Z]+\d+ /u.test(line));

const moves = (number: number, id = "card") =>
  edit(`B${number}/x`, "bot 2/ann", [set(id, `f${number}`, number)]);

type Options = Parameters<typeof openWorld>[0];

async function working(options?: Options, ids = ["card", "other"]) {
  const here = openWorld(options);
  const ann = await joined(here, "A");
  const bot = await joined(here, "B", { author: "bot for ann" });

  ann.edit(
    edit(
      "A1/x",
      "ann",
      ids.map((id) => create(id)),
    ),
  );
  await hears(ann, "A1 saved");
  bot.edit(asks("B1/x", "bot for ann", startRun("Tidy up")));
  await hears(bot, "B1 saved");

  return { here, ann, bot };
}

function stops(here: World) {
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });

  return () => {
    stored.resolve(undefined);
  };
}

test("nobody takes a card out of a hand but a person, and an agent hears who holds it", async () => {
  const { here, ann, bot } = await working();
  const ben = await joined(here, "C", { author: "ben" });

  hold(ann, 1, "card");
  await hears(ann, `hold 1 for ${toldMs}`);
  here.clock.pass(1000);
  bot.edit(moves(2));
  await hears(bot, "B2 refused held: card by ann for 3000");
  bot.edit(moves(3, "other"));
  await hears(bot, "B3 saved");
  ben.edit(edit("C1/x", "ben", [set("card", "x", 1)]));
  await hears(ben, "C1 saved");
  release(ann, 1);
  bot.edit(edit("B4/x", "bot 2/ann", [set("card", "y", 4)]));
  await hears(bot, "B4 saved");
});

test("an agent hears of 8 held objects at most", async () => {
  const ids = Array.from({ length: 9 }, (_, index) => `card ${index + 1}`);
  const { ann, bot } = await working(undefined, ids);

  hold(ann, 1, ...ids);
  await hears(ann, `hold 1 for ${toldMs}`);

  const before = bot.heard.length;

  bot.edit(
    edit(
      "B2/x",
      "bot 2/ann",
      ids.map((id) => set(id, "x", 2)),
    ),
  );
  await settle();
  expect(bot.heard.slice(before).map((line) => line.replaceAll(/ by ann for \d+/gu, ""))).toEqual([
    `B2 refused held: ${ids.slice(0, 8).join(", ")}`,
  ]);
});

test("a hold ends after 4 seconds, unless its page renews it", async () => {
  const { here, ann, bot } = await working();

  hold(ann, 1, "card");
  here.clock.pass(holdMs - 1);
  await settle();
  hold(ann, 1, "card");
  here.clock.pass(holdMs - 1);
  bot.edit(moves(2));
  await hears(bot, "B2 refused held: card by ann for 1");
  here.clock.pass(1);
  bot.edit(moves(3));
  await hears(bot, "B3 saved");
  expect(here.clock.sleeping(), "a hold needs no timer").toEqual([]);
  hold(ann, 1, "card");
  bot.edit(moves(4));
  await hears(bot, `B4 refused held: card by ann for ${holdMs}`);
});

test("the holds of a closed connection go only after its edits are decided", async () => {
  const { here, ann, bot } = await working();
  const ben = await joined(here, "C", { author: "ben" });

  hold(ann, 1, "card");

  const goOn = stops(here);

  ben.edit(edit("C1/x", "ben", [set("other", "x", 1)]));
  await becomes(() => here.batches.length, 3);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 5)]));
  ann.leaves();
  here.clock.pass(holdMs + 500);
  bot.edit(moves(2));
  goOn();
  await hears(bot, "entry 4 is A2");
  await hears(bot, `B2 refused held: card by ann for ${releasedMs}`);
  bot.edit(moves(3));
  await hears(bot, "B3 saved");
});

test("a release counts only after the edits before it, and it cannot end a newer hold", async () => {
  const { here, ann, bot } = await working();
  const ben = await joined(here, "C", { author: "ben" });

  hold(ann, 1, "card");

  const goOn = stops(here);

  ben.edit(edit("C1/x", "ben", [set("other", "x", 1)]));
  await becomes(() => here.batches.length, 3);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 5)]));
  release(ann, 1);
  bot.edit(moves(2));
  goOn();
  await hears(bot, `B2 refused held: card by ann for ${holdMs}`);
  hold(ann, 2, "card");
  release(ann, 1);
  bot.edit(moves(3));
  await hears(bot, `B3 refused held: card by ann for ${holdMs}`);
});

const grantsOf = ({ heard }: Tab): Array<string> => heard.filter((line) => line.startsWith("hold"));

const namesOf = (who: string): Array<string> =>
  Array.from({ length: holdObjects }, (_, at) => `${who} ${at}`);

test("while the change of an agent is being stored, nobody gets a new hold", async () => {
  const { here, ann, bot } = await working();
  const goOn = stops(here);

  bot.edit(moves(2));
  await becomes(() => here.batches.length, 3);
  hold(ann, 1, "card");
  hold(ann, 2, "other");
  await settle();
  expect(grantsOf(ann)).toEqual([]);
  goOn();
  await becomes(() => grantsOf(ann), [`hold 1 for ${toldMs}`, `hold 2 for ${toldMs}`]);
});

test("a frame that an agent moves does not take along a card that somebody grabs meanwhile", async () => {
  const { here, ann, bot } = await working(undefined, ["frame"]);

  ann.edit(edit("A2/x", "ann", [createAt("card", { in: "frame" })]));
  await hears(ann, "A2 saved");

  const goOn = stops(here);

  bot.edit(seenUpTo(3, edit("B2/x", "bot 2/ann", [move("frame", { x: 100 }, "")])));
  await becomes(() => here.batches.length, 4);
  hold(ann, 1, "card");
  bot.edit(seenUpTo(3, edit("B3/x", "bot 2/ann", [move("frame", { x: 200 }, "")])));
  await settle();
  expect(grantsOf(ann)).toEqual([]);
  goOn();
  await hears(ann, `hold 1 for ${toldMs}`);
  await becomes(() => answersOf(bot).some((line) => line.startsWith("B3 refused held")), true);
  expect(answersOf(bot)).toContain("B2 saved");
});

test.each(["the edit of a person", "the start of a run"])(
  "while %s is being stored, everybody gets a hold",
  async (what) => {
    const { here, ann, bot } = await working();
    const goOn = stops(here);

    if (what === "the start of a run") {
      bot.edit(asks("B2/x", "bot for ann", startRun("Another")));
    } else {
      ann.edit(edit("A2/x", "ann", [set("card", "x", 1)]));
    }

    await becomes(() => here.batches.length, 3);
    hold(ann, 1, "card");
    await hears(ann, `hold 1 for ${toldMs}`);
    goOn();
  },
);

test("while an undo is being stored, nobody gets a new hold", async () => {
  const { here, ann, bot } = await working();

  bot.edit(moves(2));
  await hears(bot, "B2 saved");

  const goOn = stops(here);

  ann.edit(asks("A2/x", "ann", undoRun(2)));
  await becomes(() => here.batches.length, 4);
  hold(ann, 1, "card");
  await settle();
  expect(grantsOf(ann)).toEqual([]);
  goOn();
  await hears(ann, `hold 1 for ${toldMs}`);
});

test("a hold that waits goes before the next group, also when an agent never stops", async () => {
  const { here, ann, bot } = await working();
  const goOn = stops(here);

  bot.edit(moves(2));
  await becomes(() => here.batches.length, 3);
  hold(ann, 1, "card");
  bot.edit(moves(3));
  await settle();
  expect(grantsOf(ann)).toEqual([]);
  goOn();
  await hears(ann, `hold 1 for ${toldMs}`);
  await hears(bot, `B3 refused held: card by ann for ${holdMs}`);
  expect(answersOf(bot)).toContain("B2 saved");
});

test("the core finds each held id in the order of the bytes", async () => {
  const ids = ["\u{1F600}", "\uE000", "\uFFFD", "a", "é", "\u{10FFFF}"];
  const { ann, bot } = await working(undefined, ids);

  const inBytes = ids.toSorted((one, other) =>
    Buffer.compare(Buffer.from(one, "utf8"), Buffer.from(other, "utf8")),
  );

  expect(ids.toSorted(compareBytes)).toEqual(inBytes);
  expect(ids.toSorted(), "what JavaScript does by itself").not.toEqual(inBytes);
  hold(ann, 1, ...ids);

  for (const [index, id] of ids.entries()) {
    bot.edit(moves(index + 2, id));
    await hears(bot, `B${index + 2} refused held: ${id} by ann for ${holdMs}`);
  }
});

test("a group without an agent and without an undo brings the core no list", async () => {
  const lists: Array<ReadonlyArray<string>> = [];

  const { ann, bot } = await working({
    openCore: async () => {
      const core = await newCore();

      return {
        ...core,
        step: (bytes) => {
          const input = decodeCoreInput(bytes);

          if (input.ok && input.value.kind.case === "decide") {
            lists.push(input.value.kind.value.heldIds);
          }

          return core.step(bytes);
        },
      };
    },
  });

  hold(ann, 1, "card");
  lists.length = 0;
  ann.edit(edit("A2/x", "ann", [set("card", "x", 1)]));
  await hears(ann, "A2 saved");
  bot.edit(moves(2));
  await hears(bot, `B2 refused held: card by ann for ${holdMs}`);
  ann.edit(asks("A3/x", "ann", undoRun(2)));
  await hears(ann, "A3 saved");
  expect(lists).toEqual([[], ["card"], ["card"]]);
});

test("one connection holds 100 objects, and a canvas as many as the core takes", async () => {
  const { here, ann, bot } = await working();
  const tabs: Array<Tab> = [];

  for (let index = 0; index < mostHeldObjects / holdObjects; index += 1) {
    const tab = await joined(here, `P${index}`, { author: `p${index}` });

    tabs.push(tab);
    hold(tab, 1, ...namesOf(`p${index}`));
    hold(tab, 2, "one more");
  }

  expect(tabs.map(grantsOf)).toEqual(tabs.map(() => [`hold 1 for ${toldMs}`]));
  hold(ann, 1, "card");
  await settle();
  expect(grantsOf(ann)).toEqual([]);
  bot.edit(moves(2));
  await hears(bot, "B2 saved");
  tabs[0]?.leaves();
  hold(ann, 1, "card");
  await hears(ann, `hold 1 for ${toldMs}`);
});

test("what a page released counts for it until its last edits are decided", async () => {
  const { here, ann } = await working();
  const ben = await joined(here, "C", { author: "ben" });
  const goOn = stops(here);

  ben.edit(edit("C1/x", "ben", [set("other", "x", 1)]));
  await becomes(() => here.batches.length, 3);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 5)]));

  for (let grab = 1; grab <= 5; grab += 1) {
    hold(ann, grab, ...namesOf(`${grab}`));
    release(ann, grab);
  }

  expect(grantsOf(ann)).toEqual([`hold 1 for ${toldMs}`]);
  goOn();
  await hears(ann, "A2 saved");
  hold(ann, 6, ...namesOf("6"));
  await hears(ann, `hold 6 for ${toldMs}`);
});

test("a released card does not wait for an edit for which the room had no place", async () => {
  const { here, ann, bot } = await working();
  const text = "x".repeat(60_000);
  let number = 1;

  hold(ann, 1, "card");

  for (let bytes = 0; bytes < rate.waitingBytes * 1.5; bytes += 7 * text.length) {
    number += 1;
    ann.edit(
      edit(
        `A${number}/x`,
        "ann",
        Array.from({ length: 7 }, (_, at) => set("other", `t${at}`, text)),
      ),
    );
  }

  release(ann, 1);

  for (let second = 0; second < 90; second += 1) {
    here.clock.pass(1000);
    await settle();
  }

  expect(answersOf(ann), "the room skipped the last one").not.toContain(`A${number} saved`);
  expect(ann.connection()).toBe("open");
  bot.edit(moves(2));
  await hears(bot, "B2 saved");
});

test("a second copy without a place does not free the card before the first one is decided", async () => {
  const { here, ann, bot } = await working();
  const ben = await joined(here, "C", { author: "ben" });
  const goOn = stops(here);
  const text = "x".repeat(60_000);
  const drop = edit("A2/x", "ann", [set("card", "x", 5)]);

  hold(ann, 1, "card");
  await hears(ann, `hold 1 for ${toldMs}`);
  ben.edit(edit("C1/x", "ben", [set("other", "x", 1)]));
  await becomes(() => here.batches.length, 3);
  ann.edit(drop);
  bot.edit(moves(2));
  await settle();
  ann.leaves();

  const again = await joined(here, "A", { position: 2 });
  let number = 2;

  for (let small = 0; small < openEdits; small += 1) {
    number += 1;
    again.edit(edit(`A${number}/x`, "ann", [set("other", "y", number)]));
  }

  for (let bytes = 0; bytes < rate.waitingBytes * 1.5; bytes += 7 * text.length) {
    number += 1;
    again.edit(
      edit(
        `A${number}/x`,
        "ann",
        Array.from({ length: 7 }, (_, at) => set("other", `t${at}`, text)),
      ),
    );
  }

  again.edit(drop);
  await settle();
  expect(again.connection()).toBe("open");
  goOn();
  await hears(bot, `B2 refused held: card by ann for ${holdMs}`);
});

test("a page that reads nothing collects no more than 100 grants", async () => {
  const { ann, bot } = await working();

  ann.isDeaf(true);

  for (let grab = 1; grab <= 1000; grab += 1) {
    hold(ann, grab, "card");
    release(ann, grab);
  }

  const before = grantsOf(ann).length;

  expect(before, "those that fit into one window").toBeLessThan(200);
  ann.isDeaf(false);

  for (const bytes of ann.marks) {
    ann.say({ case: "mark", value: { bytes } });
  }

  await settle();
  expect(grantsOf(ann).length - before).toBeLessThanOrEqual(holdObjects);
  bot.edit(moves(2));
  await hears(bot, "B2 saved");
});

test("an agent holds nothing", async () => {
  const { ann, bot } = await working();

  hold(bot, 1, "card");
  bot.edit(moves(2));
  await hears(bot, "B2 saved");
  expect(grantsOf(bot)).toEqual([]);
  expect(ann.connection()).toBe("open");
});

test("a refusal that is given again names no holds when nobody has them any more", async () => {
  const { here, ann, bot } = await working();
  const confirmed = Promise.withResolvers<undefined>();

  here.confirm(async (really) => {
    await confirmed.promise;

    return really();
  });
  hold(ann, 1, "card");
  bot.edit(moves(2));
  await becomes(here.questions, 1);

  const again = await joined(here, "B", { author: "bot for ann", position: 2 });

  release(ann, 1);
  again.edit(moves(2));
  confirmed.resolve(undefined);
  await becomes(() => answersOf(again).length, 1);
  expect(answersOf(again)).toEqual(["B2 refused held"]);
});

function heldBySlowPage(here: World, tab: Tab, rate: number) {
  const over = new AbortController();
  const heard = tab.heard.length;

  const page = newPageHolds({
    clock: { now: () => here.clock.now() * rate, sleep: () => new Promise(() => {}) },
    ...{ stopped: over.signal, newestEdit: async () => 0, openEdits: () => [] },
    send: (value) => {
      tab.say({ case: "hold", value });
    },
    announce: () => {},
  });

  page.began();

  const mine = page.hold(["card"]);

  return {
    isGranted: mine.isGranted,
    hears: async (): Promise<void> => {
      await becomes(() => tab.heard.length > heard, true);

      const [, grab, lifeMs] = /^hold (\d+) for (\d+)$/u.exec(tab.heard[heard] ?? "") ?? [];

      page.granted({ grab: Number(grab), lifeMs: Number(lifeMs) });
    },
  };
}

test("a page with a slow clock stops believing in its hold before an agent gets the card", async () => {
  const { here, ann, bot } = await working();
  const slow = 1 - clockMarginMs / holdMs;
  const page = heldBySlowPage(here, ann, slow);

  await page.hears();
  expect(page.isGranted()).toBe(true);
  here.clock.pass(holdMs - clockMarginMs);
  expect(page.isGranted(), "its clock is slow").toBe(true);
  here.clock.pass(clockMarginMs - 1);
  bot.edit(moves(2));
  await hears(bot, "B2 refused held: card by ann for 1");
  here.clock.pass(1);
  expect(page.isGranted()).toBe(false);
  bot.edit(moves(3));
  await hears(bot, "B3 saved");
});

async function takenFromTheDead() {
  const here = openWorld();

  await takes(here.journal, "canvas");
  here.database.exec("UPDATE canvas SET extended = extended - 5000");

  return here;
}

const passes = async (here: World, ms: number): Promise<void> => {
  for (let passed = 0; passed < ms; passed += 250) {
    here.clock.pass(250);
    await settle();
  }
};

test("after a takeover, agents and undo wait for the holds of the last owner, and nobody else", async () => {
  const here = await takenFromTheDead();
  const ann = await joined(here, "A");
  const bot = await joined(here, "B", { author: "bot for ann" });
  const undoer = await joined(here, "C", { author: "ann" });

  bot.edit(asks("B1/x", "bot for ann", startRun("Tidy up")));
  await hears(bot, "B1 saved");
  bot.edit(edit("B2/x", "bot 1/ann", [create("theirs")]));
  bot.edit(edit("B3/x", "bot 1/ann", [set("theirs", "x", 3)]));
  undoer.edit(asks("C1/x", "ann", undoRun(1)));
  ann.edit(edit("A1/x", "ann", [create("card")]));
  await hears(ann, "A1 saved");
  hold(ann, 1, "card");
  await becomes(() => ann.heard.some((line) => line.startsWith("hold 1")), true);
  await passes(here, claims.lastsMs);
  expect(answersOf(bot), "one claim lifetime").toEqual(["B1 saved"]);
  expect(answersOf(undoer)).toEqual([]);
  await passes(here, clockMarginMs);
  await hears(bot, "B3 saved");
  expect(answersOf(bot)).toEqual(["B1 saved", "B2 saved", "B3 saved"]);
  await becomes(() => answersOf(undoer).length, 1);
});

test.each([
  ["before the wait ends", 1000],
  ["after it", claims.lastsMs + clockMarginMs + 1000],
])(
  "an agent waits for space and for the holds of the last owner, when space comes %s",
  async (_, spaceMs) => {
    const here = await takenFromTheDead();
    const ann = await joined(here, "A");
    const bot = await joined(here, "B", { author: "bot for ann" });
    const waitMs = claims.lastsMs + clockMarginMs;

    bot.edit(asks("B1/x", "bot for ann", startRun("Tidy up")));
    await hears(bot, "B1 saved");
    here.answer(async () => ({ tag: "failed", reason: "full" }));
    ann.edit(edit("A1/x", "ann", [create("card")]));
    bot.edit(edit("B2/x", "bot 1/ann", [create("theirs")]));
    await passes(here, spaceMs);
    expect([new Set(ann.whyLater()), new Set(bot.whyLater())]).toEqual([
      new Set([LaterReason.storageFull]),
      new Set([LaterReason.storageFull]),
    ]);
    expect([answersOf(ann), answersOf(bot)]).toEqual([[], ["B1 saved"]]);

    here.answer(async (batch, really) => really(batch));

    if (spaceMs < waitMs) {
      await passes(here, waitMs - spaceMs - 250);
      expect([answersOf(ann), answersOf(bot)]).toEqual([["A1 saved"], ["B1 saved"]]);
    }

    await passes(here, 6000);
    await hears(bot, "B2 saved");
    expect([answersOf(ann), answersOf(bot)]).toEqual([["A1 saved"], ["B1 saved", "B2 saved"]]);
  },
);

test("after the last owner gave the canvas back, an agent waits for nothing", async () => {
  const here = openWorld();

  await here.another();

  const bot = await joined(here, "B", { author: "bot for ann" });

  bot.edit(asks("B1/x", "bot for ann", startRun("Tidy up")));
  bot.edit(edit("B2/x", "bot 1/ann", [create("theirs")]));
  await hears(bot, "B2 saved");
});

async function stopped(here: World) {
  await here.stops();

  const rooms = openRooms(here.host("the next server"), here.out);

  onTestFinished(() => rooms.stop());

  const next = { ...here, rooms };
  const bot = await joined(next, "D", { author: "bot for ann" });

  bot.edit(edit("D1/x", "bot 2/ann", [set("card", "x", 1)]));
  await settle();

  return { next, bot };
}

test("a page that does not hear of a planned stop keeps its card", async () => {
  const { here, ann } = await working();
  const page = heldBySlowPage(here, ann, 1);

  await page.hears();

  const { next, bot } = await stopped(here);

  expect(page.isGranted(), "nobody told the page").toBe(true);
  expect(answersOf(bot)).toEqual([]);
  await passes(next, claims.lastsMs);
  expect(page.isGranted()).toBe(false);
  expect(answersOf(bot)).toEqual([]);
  await passes(next, clockMarginMs);
  await hears(bot, "D1 saved");
});

test("a hold counts at a planned stop, also when its connection was closed just before", async () => {
  const { here, ann } = await working();

  hold(ann, 1, "card");
  await hears(ann, `hold 1 for ${toldMs}`);
  ann.leaves();
  await settle();

  const { bot } = await stopped(here);

  expect(answersOf(bot)).toEqual([]);
});

test.each(["let go", "ran out"])(
  "a hold that was %s does not count at a planned stop",
  async (how) => {
    const { here, ann } = await working();

    hold(ann, 1, "card");
    await hears(ann, `hold 1 for ${toldMs}`);

    if (how === "let go") {
      release(ann, 1);
    } else {
      here.clock.pass(holdMs);
    }

    await settle();

    const { bot } = await stopped(here);

    await hears(bot, "D1 saved");
  },
);

test("a drop that a planned stop leaves undecided keeps agents away on the next server", async () => {
  const { here, ann } = await working();
  const ben = await joined(here, "C", { author: "ben" });

  hold(ann, 1, "card");
  await hears(ann, `hold 1 for ${toldMs}`);

  const goOn = stops(here);

  ben.edit(edit("C1/x", "ben", [set("other", "x", 1)]));
  await becomes(() => here.batches.length, 3);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 5)]));
  release(ann, 1);
  await settle();

  const stopping = here.rooms.stop();

  goOn();
  await stopping;

  const { next, bot } = await stopped(here);

  expect(answersOf(ann), "the drop was not decided").toEqual(["A1 saved"]);
  expect(answersOf(bot)).toEqual([]);

  const back = await joined(next, "A", { position: 3 });

  back.edit(edit("A2/x", "ann", [set("card", "x", 5)]));
  await hears(back, "A2 saved");
  expect(answersOf(bot)).toEqual([]);
});

test("a server that stops before it has waited does not make the canvas free", async () => {
  const here = await takenFromTheDead();
  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [create("card")]));
  await hears(ann, "A1 saved");

  const starter = await joined(here, "B", { author: "bot for ann" });

  starter.edit(asks("B1/x", "bot for ann", startRun("Tidy up")));
  await hears(starter, "B1 saved");
  await passes(here, claims.lastsMs - 1000);

  const { bot } = await stopped(here);

  expect(answersOf(bot), "the holds of the first server").toEqual([]);
});

test.each([
  { leftMs: 1000, told: [`hold 1 for ${1000 - clockMarginMs}`] },
  { leftMs: clockMarginMs, told: [] },
])("no hold outlives a claim with $leftMs ms left", async ({ leftMs, told }) => {
  const here = openWorld({}, undefined, {
    claims: (real) => ({
      ...real,
      open: async (...given) => {
        const { claim, kept } = await real.open(...given);

        return { claim, kept: { ...kept, leftMs: () => leftMs } };
      },
    }),
  });

  const ann = await joined(here, "A");

  hold(ann, 1, "card");
  await settle();
  expect(ann.heard.slice(1)).toEqual(told);
});

const told = (tab: Tab) => tab.heard.filter((line) => line.startsWith("hold"));

function hostThatStores() {
  const answers: Array<(isSure: boolean) => void> = [];
  let isSure = false;

  const mayHold = () =>
    isSure ||
    new Promise<boolean>((resolve) => {
      answers.push(resolve);
    });

  const here = openWorld({}, undefined, {
    claims: (real) => ({
      ...real,
      open: async (...given) => {
        const { claim, kept } = await real.open(...given);

        return { claim, kept: { ...kept, mayHold, marginMs: 1000 } };
      },
    }),
  });

  return {
    here,
    asked: () => answers.length,
    forgets: () => {
      isSure = false;
    },
    answers: async (next: boolean) => {
      isSure = next;
      answers.at(-1)?.(next);
      await settle();
    },
  };
}

test("a hold begins, and goes on, only after the host has stored it", async () => {
  const { here, asked, answers, forgets } = hostThatStores();
  const [ann, ben] = [await joined(here, "A"), await joined(here, "C", { author: "ben" })];

  hold(ann, 1, "card");
  hold(ben, 1, "other");
  await settle();
  expect([told(ann), told(ben), asked()], "one question for both").toEqual([[], [], 1]);
  await answers(false);
  expect(told(ann)).toEqual([]);
  hold(ann, 1, "card");
  await settle();
  expect(asked()).toBe(2);
  await answers(true);
  expect([told(ann), told(ben)]).toEqual([["hold 1 for 3000"], ["hold 1 for 3000"]]);

  forgets();
  here.clock.pass(1500);
  hold(ann, 1, "card");
  await settle();
  expect(told(ann)).toHaveLength(1);
  await answers(true);
  expect(told(ann)).toHaveLength(2);
});

test("a page that let go while the host stored gets no hold", async () => {
  const { here, answers } = hostThatStores();
  const ann = await joined(here, "A");

  hold(ann, 1, "card");
  await settle();
  release(ann, 1);
  await answers(true);
  expect(ann.heard.slice(1)).toEqual([]);
});

test("a hold that the host has just stored waits for an agent's edit that opened meanwhile", async () => {
  const { here, asked, answers } = hostThatStores();
  const ann = await joined(here, "A");
  const bot = await joined(here, "B", { author: "bot for ann" });

  ann.edit(edit("A1/x", "ann", [createAt("frame", {}), createAt("card", { in: "frame" })]));
  await hears(ann, "A1 saved");
  bot.edit(asks("B1/x", "bot for ann", startRun("Tidy up")));
  await hears(bot, "B1 saved");
  hold(ann, 1, "card");
  await settle();
  expect(asked()).toBe(1);

  const goOn = stops(here);

  bot.edit(seenUpTo(2, edit("B2/x", "bot 2/ann", [move("frame", { x: 100 }, "")])));
  await becomes(() => here.batches.length, 3);
  await answers(true);
  expect(told(ann)).toEqual([]);
  goOn();
  await hears(ann, "hold 1 for 3000");
  await hears(bot, "B2 saved");
});
