import { expect, test } from "vite-plus/test";

import { asks, create, createAt, edit, set, startRun } from "../../core/test/words.ts";
import { becomes, hears, joined, openWorld } from "./harness.ts";

test("a hold on a child blocks a change to its parent and names only the child", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const bot = await joined(here, "B", { author: "bot for ann" });

  ann.edit(
    edit("A1/a", "ann", [create("parent"), createAt("child", { in: "parent" }), create("other")]),
  );
  await hears(ann, "A1 saved");
  bot.edit(asks("B1/b", "bot for ann", startRun()));
  await hears(bot, "B1 saved");
  ann.say({ case: "hold", value: { grab: 1, objectIds: ["child"], over: false } });
  await hears(ann, "hold 1 for 3750");
  bot.edit(edit("B2/b", "bot 2/ann", [set("parent", "name", "new")]));
  const answers = () => bot.heard.filter((line) => line.startsWith("B2 "));

  await becomes(() => answers().length, 1);
  expect(answers()).toEqual(["B2 refused held: child by ann for 4000"]);
  expect(here.problems).toEqual([]);
});

test("a refusal names the blocking hold and not an unrelated one", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const ben = await joined(here, "C", { author: "ben" });
  const bot = await joined(here, "B", { author: "bot for ann" });

  ann.edit(edit("A1/a", "ann", [create("card"), create("unrelated")]));
  await hears(ann, "A1 saved");
  bot.edit(asks("B1/b", "bot for ann", startRun()));
  await hears(bot, "B1 saved");
  ann.say({ case: "hold", value: { grab: 1, objectIds: ["card"], over: false } });
  await hears(ann, "hold 1 for 3750");
  ben.say({ case: "hold", value: { grab: 1, objectIds: ["unrelated"], over: false } });
  await hears(ben, "hold 1 for 3750");
  bot.edit(edit("B2/b", "bot 2/ann", [set("card", "name", "new")]));
  const answers = () => bot.heard.filter((line) => line.startsWith("B2 "));

  await becomes(() => answers().length, 1);
  expect(answers()).toEqual(["B2 refused held: card by ann for 4000"]);
  expect(here.problems).toEqual([]);
});
