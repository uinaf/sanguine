import { expect, test } from "vite-plus/test";

import { asks, create, createAt, edit, seenUpTo, startRun } from "../../core/test/words.ts";
import { becomes, hears, joined, openWorld } from "./harness.ts";

test("a hold on an unused id cannot block creation under a held parent", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const bot = await joined(here, "B", { author: "bot for ann" });

  ann.edit(edit("A1/a", "ann", [create("3")]));
  await hears(ann, "A1 saved");
  bot.edit(asks("B1/b", "bot for ann", startRun()));
  await hears(bot, "B1 saved");
  ann.say({ case: "hold", value: { grab: 1, objectIds: ["2", "3"], over: false } });
  await hears(ann, "hold 1 for 3750");
  bot.edit(seenUpTo(2, edit("B2/b", "bot 2/ann", [createAt("2", { in: "3" })])));
  const answers = () => bot.heard.filter((line) => line.startsWith("B2 "));

  await becomes(() => answers().length, 1);
  expect(answers()).toEqual(["B2 refused held: 3 by ann for 4000"]);
  expect(here.problems).toEqual([]);
});
