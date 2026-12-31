import { expect, test } from "vite-plus/test";

import { asks, create, edit, remove, set, startRun } from "../../core/test/words.ts";
import { becomes, hears, joined, openWorld, settle, type Tab } from "./harness.ts";

function grab(tab: Tab, number: number, over = false) {
  tab.say({ case: "hold", value: { grab: number, objectIds: over ? [] : ["card"], over } });
}

const request = (n: number) => edit(`B${n}/b`, "bot 2/ann", [set("card", `x${n}`, 1)]);

async function slowReader() {
  const here = openWorld();
  const ann = await joined(here, "A");
  const ben = await joined(here, "C", { author: "ben" });
  const bot = await joined(here, "B", { author: "bot for ann" });

  ann.edit(edit("A1/a", "ann", [create("card"), create("gate")]));
  await hears(ann, "A1 saved");
  bot.edit(asks("B1/b", "bot for ann", startRun()));
  await hears(bot, "B1 saved");
  grab(ann, 1);
  await hears(ann, "hold 1 for 3750");

  const marks = bot.marks.length;
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const third = Promise.withResolvers<void>();

  bot.isDeaf(true);
  here.answer(async (batch, really) => {
    if (batch.expectedHead === 2) {
      await first.promise;
    } else if (batch.expectedHead === 3) {
      await second.promise;
    } else {
      await third.promise;
    }

    return really(batch);
  });

  const text = "x".repeat(50_000);

  ben.edit(edit("C1/c", "ben", [create("large", { a: text, b: text, c: text, d: text })]));
  await becomes(() => here.batches.length, 3);

  const answer = (n: number) => bot.heard.find((line) => line.startsWith(`B${n} `));

  return {
    here,
    ann,
    ben,
    second,
    third,
    async decide() {
      ben.edit(edit("C2/c", "ben", [set("gate", "c", 2)]));
      bot.edit(request(2));
      await settle();
      here.clock.pass(1000);
      first.resolve();
      await becomes(() => here.batches.length, 4);
    },
    async read(after: number) {
      await settle();
      expect(answer(2)).toBeUndefined();
      expect(bot.marks.length).toBeGreaterThan(marks);
      here.clock.pass(after);
      bot.isDeaf(false);

      for (const bytes of bot.marks.slice(marks)) {
        bot.say({ case: "mark", value: { bytes } });
      }

      await becomes(() => answer(2) !== undefined, true);

      return answer(2);
    },
    async fresh() {
      bot.edit(request(3));
      await becomes(() => answer(3) !== undefined, true);
      expect(here.problems).toEqual([]);

      return answer(3);
    },
    finish() {
      first.resolve();
      second.resolve();
      third.resolve();
    },
  };
}

test.each<[string, number, string, string]>([
  ["unchanged", 500, ": card by ann for 2500", "refused held: card by ann for 2500"],
  ["expired", 3100, "", "saved"],
  ["released", 500, "", "saved"],
  ["renewed", 500, ": card by ann for 3500", "refused held: card by ann for 3500"],
  ["renewed", 3100, ": card by ann for 900", "refused held: card by ann for 900"],
  ["new grab", 500, "", "refused held: card by ann for 3500"],
  ["new holder", 500, "", "refused held: card by ben for 3500"],
])(
  "the original hold is %s when the reader catches up after %i ms",
  async (change, after, old, next) => {
    const reader = await slowReader();
    const { ann, ben } = reader;

    try {
      await reader.decide();

      if (change === "renewed") {
        grab(ann, 1);
        await becomes(() => ann.heard.filter((line) => line === "hold 1 for 3750").length, 2);
      } else if (change === "released" || change === "new grab" || change === "new holder") {
        grab(ann, 1, true);

        if (change !== "released") {
          grab(change === "new grab" ? ann : ben, 2);
        }
      }

      reader.second.resolve();
      await hears(ben, "C2 saved");

      if (change === "new grab" || change === "new holder") {
        await hears(change === "new grab" ? ann : ben, "hold 2 for 3750");
      }

      expect(await reader.read(after)).toBe(`B2 refused held${old}`);
      reader.third.resolve();
      expect(await reader.fresh()).toBe(`B3 ${next}`);
    } finally {
      reader.finish();
    }
  },
);

test.each<[string, boolean, number]>([
  ["saved", false, 500],
  ["saved", false, 3100],
  ["saved", true, 500],
  ["refused", false, 500],
  ["refused", true, 500],
])(
  "a lost %s answer ends the hold even across reconnect (retry %s, delay %i ms)",
  async (outcome, retry, after) => {
    const reader = await slowReader();
    const { here, ann, ben } = reader;
    const saved = outcome === "saved";
    const earlier = edit("A2/a", "ann", [saved ? set("gate", "v", 1) : remove("none")]);

    try {
      ann.edit(earlier);
      grab(ann, 1, true);
      await reader.decide();
      ann.leaves();
      reader.second.resolve();
      await hears(ben, "C2 saved");
      await settle();
      expect(ann.heard.some((line) => line.startsWith("A2 "))).toBe(false);

      const again = await joined(here, "A");

      ben.edit(edit("C3/c", "ben", [set("gate", "c", 3)]));
      await becomes(() => here.batches.length, 5);

      if (retry) {
        again.edit(earlier);
      }

      expect(await reader.read(after)).toBe("B2 refused held");
      expect(again.heard.some((line) => line.startsWith("A2 "))).toBe(false);
      reader.third.resolve();
      await hears(ben, "C3 saved");

      if (retry) {
        await hears(again, saved ? "A2 saved" : "A2 refused objectMissing");
      }

      expect(await reader.fresh()).toBe("B3 saved");
    } finally {
      reader.finish();
    }
  },
);
