import { test } from "vite-plus/test";

import {
  asks,
  create,
  edit,
  endRun,
  seenUpTo,
  set,
  startRun,
  undoRun,
} from "../../core/test/words.ts";
import { hears, joined, openWorld, type World } from "./harness.ts";

function restore({ database }: World, backTo: number, history = "restored"): void {
  database
    .prepare(
      `UPDATE canvas SET history = ?,
        earlier = json_insert(earlier, '$[#]', json_object('history', history, 'backTo', ?))`,
    )
    .run(history, backTo);
}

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
  bot.edit(edit("B8/x", "bot 5/ann", [set("card", "y", 4)]));
  await hears(bot, "B8 saved");
  again.edit(asks("A3/x", "ann", undoRun(3)));
  await hears(again, "A3 saved");
  again.edit(asks("A4/x", "ann", endRun(5, "stopped")));
  await hears(again, "A4 saved");
});

test("what an agent read counts up to the lowest restore point since then", async () => {
  const here = openWorld();
  const before = await joined(here, "A");

  before.edit(
    edit(
      "A1/x",
      "ann",
      ["a", "b", "c"].map((id) => create(id, { x: 1 })),
    ),
  );
  before.edit(edit("A2/x", "ann", [set("b", "x", 2)]));
  before.edit(edit("A3/x", "ann", [set("c", "x", 3)]));
  await hears(before, "A3 saved");
  restore(here, 3, "second");
  restore(here, 2, "third");

  const ann = await joined(here, "A");

  ann.edit(edit("A4/x", "ann", [create("note")]));
  await hears(ann, "reconnect");

  const bot = await joined(here, "B", { author: "bot for ann" });

  bot.edit(asks("B1/x", "bot for ann", startRun()));
  await hears(bot, "B1 saved");

  const write = (name: string, id: string, seen: number, history: string) => {
    bot.edit(seenUpTo(seen, edit(name, "bot 4/ann", [set(id, "x", 9)]), history));
  };

  write("B2/x", "c", 3, "history");
  await hears(bot, "B2 refused changed");
  write("B3/x", "c", 3, "second");
  await hears(bot, "B3 refused changed");
  write("B4/x", "a", 1, "nobody knows it");
  await hears(bot, "B4 refused changed");
  write("B5/x", "a", 1, "");
  await hears(bot, "B5 refused changed");
  write("B6/x", "b", 2, "history");
  await hears(bot, "B6 saved");
  write("B7/x", "c", 5, "third");
  await hears(bot, "B7 saved");
});
