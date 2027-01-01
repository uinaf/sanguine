import { expect, test } from "vite-plus/test";
import { claims, clockMarginMs } from "../src/budget.ts";

import {
  asks,
  create,
  edit,
  endRun,
  from,
  seenUpTo,
  set,
  startRun,
  undoRun,
} from "../../core/test/words.ts";
import { hears, joined, openWorld, passesMs, restore, settle, type World } from "./harness.ts";

test("after a restore no older run goes on, and it can still be undone", async () => {
  const here = openWorld();
  const before = await joined(here, "B", { author: "bot for ann" });

  before.edit(asks("B1/x", "bot for ann", startRun("old")));
  before.edit(edit("B2/x", "bot 1/ann", [create("card", { x: 1 })]));
  before.edit(asks("B3/x", "bot for ann", startRun("older")));
  before.edit(seenUpTo(3, edit("B4/x", "bot 3/ann", [set("card", "x", 2)])));
  await hears(before, "B4 saved");
  restore(here, 4);

  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [create("note")]));
  await hears(ann, "reconnect");

  const [bot, again] = [
    await joined(here, "B", { author: "bot for ann" }),
    await joined(here, "A"),
  ];

  bot.edit(seenUpTo(3, edit("B4/x", "bot 3/ann", [set("card", "x", 2)])));
  await hears(bot, "B4 saved");
  bot.edit(edit("B5/x", "bot 3/ann", [set("card", "x", 3)]));
  await hears(bot, "B5 refused runEnded");
  bot.edit(asks("B6/x", "bot 3/ann", undoRun(3)));
  await hears(bot, "B6 refused runEnded");
  again.edit(asks("A2/x", "ann", endRun(3, "stopped")));
  await hears(again, "A2 refused runEnded");
  bot.edit(asks("B7/x", "bot for ann", startRun("new")));
  await hears(bot, "B7 saved");
  bot.edit(from("restored", edit("B8/x", "bot 5/ann", [set("card", "y", 4)])));
  await hears(bot, "B8 saved");
  again.edit(asks("A3/x", "ann", undoRun(3)));
  await hears(again, "A3 saved");
  again.edit(from("restored", asks("A4/x", "ann", endRun(5, "stopped"))));
  await hears(again, "A4 saved");
});

test.each([
  ["is still in the log", 1],
  ["the log does not have any more", 9],
])("a page whose last position before a restore %s gets the whole canvas", async (_, position) => {
  const here = openWorld();
  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [create("card")]));
  ann.edit(edit("A2/x", "ann", [set("card", "x", 1)]));
  await hears(ann, "A2 saved");
  restore(here, 2);
  ann.edit(edit("A3/x", "ann", [set("card", "x", 2)]));
  await hears(ann, "reconnect");

  const again = await joined(here, "A", { position });

  await hears(again, "entry 2 is A2");
  expect(again.heard.slice(1, 3)).toEqual(["entry 1 is A1", "entry 2 is A2"]);
});

test("a person can undo a run from before a restore, up to the lowest restore point since", async () => {
  const here = openWorld();
  const bot = await joined(here, "B", { author: "bot for ann" });

  for (const number of [1, 2, 3, 4]) {
    bot.edit(asks(`B${number}/x`, "bot for ann", startRun(`run ${number}`)));
  }

  await hears(bot, "B4 saved");
  restore(here, 3, "second");
  restore(here, 2, "third");

  const before = await joined(here, "A");

  before.edit(edit("A1/x", "ann", [create("note")]));
  await hears(before, "reconnect");

  const ann = await joined(here, "A");

  const undo = (name: string, run: number, history: string) => {
    const number = Number(/\d+/u.exec(name)?.[0]);

    ann.edit(from(history, asks(name, "ann", undoRun(run), number)));
  };

  undo("A2/x", 3, "history");
  await hears(ann, "A2 refused runEnded");
  undo("A3/x", 3, "second");
  await hears(ann, "A3 refused runEnded");
  undo("A4/x", 1, "nobody knows it");
  await hears(ann, "A4 refused runEnded");
  undo("A5/x", 1, "");
  await hears(ann, "A5 refused runEnded");
  undo("A6/x", 2, "history");
  await hears(ann, "A6 saved");
  undo("A7/x", 1, "second");
  await hears(ann, "A7 saved");
  undo("A8/x", 3, "third");
  await hears(ann, "A8 saved");
});

function goBack(here: World, ...points: ReadonlyArray<number>): void {
  for (const point of points) {
    restore(here, point, `back to ${point}`);
    here.database.prepare("DELETE FROM entry WHERE position > ?").run(point);
    here.database.prepare("UPDATE log SET head = min(head, ?)").run(point);
  }
}

test("a run that two histories have is undone once, and again only after a restore took the undo", async () => {
  const here = openWorld();
  const bot = await joined(here, "B", { author: "bot for ann" });

  bot.edit(asks("B1/x", "bot for ann", startRun("one")));
  bot.edit(edit("B2/x", "bot 1/ann", [create("card")]));
  bot.edit(asks("B3/x", "bot for ann", startRun("two")));
  bot.edit(seenUpTo(3, edit("B4/x", "bot 3/ann", [set("card", "x", 1)])));
  await hears(bot, "B4 saved");
  goBack(here, 4);
  bot.edit(edit("B5/x", "bot 3/ann", [create("late")]));
  await hears(bot, "reconnect");

  const ann = await joined(here, "A");

  ann.edit(from("history", asks("A1/x", "ann", undoRun(3))));
  await hears(ann, "A1 saved");
  ann.edit(from("back to 4", asks("A2/x", "ann", undoRun(3))));
  await hears(ann, "A2 undone");
  goBack(here, 3);
  ann.edit(edit("A3/x", "ann", [create("later")]));
  await hears(ann, "reconnect");

  const ben = await joined(here, "C", { author: "ben" });

  ben.edit(from("history", asks("C1/x", "ben", undoRun(3))));
  await hears(ben, "C1 saved");
  ben.edit(from("back to 4", asks("C2/x", "ben", undoRun(3))));
  await hears(ben, "C2 undone");
});

async function restored(...points: ReadonlyArray<number>) {
  const here = openWorld();
  const before = await joined(here, "B", { author: "bot for ann" });

  before.edit(asks("B1/x", "bot for ann", startRun("one")));
  before.edit(asks("B2/x", "bot for ann", startRun("two")));
  before.edit(edit("B3/x", "bot 2/ann", [create("card", { x: 1 })]));
  before.edit(edit("B4/x", "bot 2/ann", [create("other")]));
  await hears(before, "B4 saved");
  goBack(here, ...points);
  before.edit(edit("B5/x", "bot 2/ann", [create("late")]));
  await hears(before, "reconnect");

  return {
    here,
    bot: await joined(here, "C", { author: "bot for ann" }),
    ann: await joined(here, "A"),
  };
}

test("a run that began at the restore point itself is over", async () => {
  const { bot, ann } = await restored(2);

  bot.edit(edit("C1/x", "bot 2/ann", [create("new")]));
  await hears(bot, "C1 refused runEnded");
  bot.edit(from("back to 2", edit("C2/x", "bot 2/ann", [create("new")])));
  await hears(bot, "C2 refused runEnded");
  ann.edit(asks("A1/x", "ann", endRun(2, "stopped")));
  await hears(ann, "A1 refused runEnded");
  ann.edit(from("back to 2", asks("A2/x", "ann", endRun(2, "stopped"))));
  await hears(ann, "A2 refused runEnded");
});

test("a run that began after the newest restore goes on, also below an older restore point", async () => {
  const { bot } = await restored(2, 1);

  bot.edit(asks("C1/x", "bot for ann", startRun("new")));
  await hears(bot, "C1 saved");
  bot.edit(from("back to 1", edit("C2/x", "bot 2/ann", [create("new")])));
  await hears(bot, "C2 saved");
});

test("a run from between two restores is over", async () => {
  const { here, bot } = await restored(1);

  bot.edit(asks("C1/x", "bot for ann", startRun("between")));
  await hears(bot, "C1 saved");
  goBack(here, 2);
  bot.edit(edit("C2/x", "bot 2/ann", [create("late")]));
  await hears(bot, "reconnect");

  const again = await joined(here, "D", { author: "bot for ann" });

  again.edit(edit("D1/x", "bot 2/ann", [create("late")]));
  await hears(again, "D1 refused runEnded");
});

const inNewRun = (name: string) => seenUpTo(1, edit(name, "bot 2/ann", [set("card", "x", 2)]));

test("an agent's edit counts only in the present history, whatever it has seen", async () => {
  const here = openWorld();
  const first = await joined(here, "O", { author: "owner" });

  first.edit(edit("O1/x", "owner", [create("card", { x: 1 })]));
  await hears(first, "O1 saved");
  restore(here, 1);

  const before = await joined(here, "O", { author: "owner" });

  before.edit(edit("O2/x", "owner", [create("note")]));
  await hears(before, "reconnect");

  const bot = await joined(here, "B", { author: "bot for ann" });

  bot.edit(asks("B1/x", "bot for ann", startRun("new")));
  await hears(bot, "B1 saved");

  bot.edit(from("history", inNewRun("B2/x")));
  await hears(bot, "B2 refused runEnded");
  bot.edit(from("nobody knows it", inNewRun("B3/x")));
  await hears(bot, "B3 refused runEnded");
  bot.edit(from("", inNewRun("B4/x")));
  await hears(bot, "B4 refused runEnded");
  bot.edit(from("restored", inNewRun("B5/x")));
  await hears(bot, "B5 saved");
});

test("nothing from a lost run reaches the new run with its number", async () => {
  const { bot, ann } = await restored(1);
  const late = [create("late")];

  bot.edit(asks("C1/x", "bot for ann", startRun("new")));
  await hears(bot, "C1 saved");
  bot.edit(edit("C2/x", "bot 2/ann", late));
  await hears(bot, "C2 refused runEnded");
  bot.edit(from("", edit("C3/x", "bot 2/ann", late)));
  await hears(bot, "C3 refused runEnded");
  bot.edit(asks("C4/x", "bot 2/ann", endRun(2)));
  await hears(bot, "C4 refused runEnded");
  ann.edit(asks("A1/x", "ann", endRun(2, "stopped")));
  await hears(ann, "A1 refused runEnded");
  ann.edit(asks("A2/x", "ann", undoRun(2)));
  await hears(ann, "A2 refused runEnded");

  ann.edit(edit("A3/x", "ann", [create("card", { x: 1 })]));
  await hears(ann, "A3 saved");
  bot.edit(seenUpTo(3, edit("C5/x", "bot 2/ann", [set("card", "x", 2)]), "back to 1"));
  await hears(bot, "C5 saved");
  ann.edit(from("back to 1", asks("A4/x", "ann", undoRun(2))));
  await hears(ann, "A4 saved");
  ann.edit(asks("A5/x", "ann", undoRun(2)));
  await hears(ann, "A5 refused runEnded");
  ann.edit(asks("A6/x", "ann", undoRun(1)));
  await hears(ann, "A6 saved");
});

test("an edit that was saved before a restore still gets its first answer", async () => {
  const { bot, here } = await restored(1);
  const again = await joined(here, "B", { author: "bot for ann" });

  bot.edit(asks("C1/x", "bot for ann", startRun("new")));
  await hears(bot, "C1 saved");
  again.edit(asks("B1/x", "bot for ann", startRun("one")));
  await hears(again, "B1 saved");
  bot.edit(from("back to 1", edit("C2/x", "bot 2/ann", [create("mine")])));
  await hears(bot, "C2 saved");
  goBack(here, 3);
  bot.edit(from("back to 1", edit("C3/x", "bot 2/ann", [create("late")])));
  await hears(bot, "reconnect");

  const last = await joined(here, "C", { author: "bot for ann" });

  last.edit(from("back to 1", edit("C2/x", "bot 2/ann", [create("mine")])));
  await hears(last, "C2 saved");
  last.edit(from("back to 1", edit("C3/x", "bot 2/ann", [create("late")])));
  await hears(last, "C3 refused runEnded");
});

test("S2: a retry finds only the removal retained by the restore", async () => {
  const here = openWorld();

  const remove = (id: number) =>
    here.rooms.endAccess("canvas", {
      personId: "ben",
      endsRuns: true,
      by: "owner",
      requestId: new Uint8Array(16).fill(id),
    });

  expect(await remove(1)).toEqual({ tag: "stored", history: "history", position: 1 });
  expect(await remove(2)).toEqual({ tag: "stored", history: "history", position: 2 });
  await here.rooms.reopen("canvas");
  goBack(here, 1);
  await here.rooms.reached("canvas");
  const retry = remove(1);
  await settle();
  await passesMs(here, claims.lastsMs + clockMarginMs);
  expect(await retry).toEqual({ tag: "stored", history: "back to 1", position: 1 });
  expect(here.batches).toHaveLength(2);
  expect(await remove(2)).toEqual({ tag: "stored", history: "back to 1", position: 2 });
  expect(here.batches).toHaveLength(3);
});
