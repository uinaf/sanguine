import { expect, test } from "vite-plus/test";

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
import { openRooms } from "../../room/src/rooms.ts";
import { becomes, hears, joined, named, openWorld } from "../../room/test/harness.ts";

test("an undo whose answer was lost is still saved when it comes again after 1,000 closings", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const bot = await joined(here, "B", { author: "bot for ann" });
  const cat = await joined(here, "C", { author: "cat for ben" });

  ann.edit(edit("A1/x", "ann", [create("card", { x: 1 })]));
  await hears(ann, "A1 saved");
  bot.edit(asks("B1/x", "bot for ann", startRun("work")));
  bot.edit(seenUpTo(2, edit("B2/x", "bot 2/ann", [set("card", "x", 2)])));
  await hears(bot, "B2 saved");

  const undo = named(asks("A2/x", "ann", undoRun(2)).edit);
  const stored = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let isLost = true;

  here.answer(async (batch, really) => {
    const answer = await really(batch);

    if (isLost) {
      isLost = false;
      stored.resolve();
      await release.promise;
    }

    return answer;
  });

  ann.say({ case: "edit", value: undo });
  await stored.promise;
  ann.leaves();
  release.resolve();
  await becomes(() => here.rooms.state("canvas"), "serving");

  let number = 1;

  for (let other = 0; other < 1000; other += 1) {
    const position = 5 + other * 2;

    cat.edit(asks(`C${number}/x`, "cat for ben", startRun("work")));
    number += 1;
    cat.edit(asks(`C${number}/x`, `cat ${position}/ben`, endRun(position)));
    number += 1;
  }

  await becomes(() => cat.savedAt.length, 2000);
  await here.stops();

  const rooms = openRooms(here.host("the next server"), here.out);
  const next = { ...here, rooms };
  const again = await joined(next, "A");

  again.say({ case: "edit", value: { ...undo, number: 3 } });
  await becomes(() => again.savedAt, ["A3 at 4"]);
  expect(again.heard.filter((line) => line.startsWith("A3 "))).toEqual(["A3 saved"]);
  await rooms.stop();
});
