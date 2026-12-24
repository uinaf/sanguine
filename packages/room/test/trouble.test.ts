import type { Answer } from "@sanguine.build/journal";
import { expect, test } from "vite-plus/test";

import { create, edit, readEntries, set } from "../../core/test/words.ts";
import { patience } from "../src/commit.ts";
import { eventually, hears, joined, openWorld, settle, type Tab, type World } from "./harness.ts";

const card = edit("A1/x", "ann", [create("card", { x: 0 })]);
const failed: Answer = { tag: "failed", reason: "unavailable" };
const tooLarge: Answer = { tag: "failed", reason: "too_large" };

const hasSentGroup = (here: World): boolean =>
  here.batches.some(({ entries }) => entries.length > 1);

/** Lets time pass until the tab hears the line or loses its connection. */
const passUntil = (here: World, tab: Tab, line: string): Promise<void> =>
  eventually(async () => {
    await settle();
    here.clock.pass(patience.longestBetweenMs);

    return tab.heard.includes(line) || tab.connection() === "closed";
  });

async function wait(here: World, ms: number, stepMs: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += stepMs) {
    await settle();
    here.clock.pass(stepMs);
  }

  await settle();
}

async function storedIn(here: World): Promise<Array<string>> {
  const reading = await here.journal.read("canvas", "history", 0);
  const entries = reading.tag === "entries" ? reading.entries.map(({ entry }) => entry) : [];

  return readEntries(entries).map(({ clientId, editNumber }) => `${clientId}${editNumber}`);
}

const answersIn = (heard: ReadonlyArray<string>): Array<string> =>
  heard.filter((line) => /^[AB]\d+ /u.test(line));

test("a connection that breaks is closed, and everyone else goes on", async () => {
  const here = openWorld();
  const bot = await joined(here, "B", { author: "bot" });
  const ann = await joined(here, "A");

  bot.breaks();
  ann.edit(card);
  await hears(ann, "A1 saved");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
  expect(bot.connection()).toBe("closed");
  expect(here.problems, "the operator hears of it").not.toEqual([]);
});

test("a group that is too large keeps its place before the edits that came later", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const first = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await first.promise;

    return batch.entries.length > 1 ? tooLarge : really(batch);
  });
  ann.edit(card);
  ann.edit(edit("A2/x", "ann", [create("note")]));
  ann.edit(edit("A3/x", "ann", [set("card", "x", 1)]));
  first.resolve(undefined);
  await eventually(() => hasSentGroup(here));
  ann.edit(edit("A4/x", "ann", [set("note", "x", 2)]));
  await passUntil(here, ann, "A4 saved");
  expect(answersIn(ann.heard)).toEqual(["A1 saved", "A2 saved", "A3 saved", "A4 saved"]);
});

test("a group that was too large once is split, also when the journal then fails", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const first = Promise.withResolvers<undefined>();
  let tries = 0;

  here.answer(async (batch, really) => {
    await first.promise;

    if (batch.entries.length === 1) {
      return really(batch);
    }

    tries += 1;

    return tries === 1 ? tooLarge : failed;
  });
  ann.edit(card);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 1)]));
  ann.edit(edit("A3/x", "ann", [set("card", "x", 2)]));
  first.resolve(undefined);
  await passUntil(here, ann, "A3 saved");
  expect(answersIn(ann.heard)).toEqual(["A1 saved", "A2 saved", "A3 saved"]);
});

test("an edit is not refused when another owner has written, because it may be stored", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.answer(async () => ({ tag: "conflict", head: 1 }));
  ann.edit(card);
  await passUntil(here, ann, "reconnect");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);
});

test.for(["fenced", "conflict"] as const)(
  "an edit whose answer was lost is not refused when the journal then says %s",
  async (tag) => {
    const here = openWorld();
    const ann = await joined(here, "A");
    let isLost = false;

    here.answer(async (batch, really) => {
      if (isLost) {
        return tag === "fenced" ? really(batch) : { tag, head: 1 };
      }

      isLost = true;
      await really(batch);
      await here.journal.claim("canvas");
      throw new Error("the connection was cut");
    });
    ann.edit(card);
    await passUntil(here, ann, "reconnect");
    expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);

    const again = await joined(here, "A");

    again.edit(card);
    await hears(again, "A1 saved");
    expect(again.savedAt).toEqual(["A1 at 1"]);
  },
);

test("a journal that fails for one second costs nobody an edit", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  let isFailing = true;

  here.answer(async (batch, really) => (isFailing ? failed : really(batch)));
  ann.edit(card);
  await wait(here, 1000, 50);
  isFailing = false;
  await wait(here, 5000, 50);
  await hears(ann, "A1 saved");
  expect(answersIn(ann.heard)).toEqual(["A1 saved"]);
});

test("ten seconds after an outage of 18 seconds, the edit is saved", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  let isDown = true;

  here.answer(async (batch, really) => {
    if (isDown) {
      throw new Error("the connection was cut");
    }

    return really(batch);
  });
  ann.edit(card);
  await wait(here, 18_000, 1000);
  isDown = false;
  await wait(here, 10_000, 1000);
  expect(answersIn(ann.heard)).toEqual(["A1 saved"]);
});

test("an edit that arrived is stored, also when its sender left before its turn", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const first = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await first.promise;

    return really(batch);
  });
  ann.edit(card);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 1)]));
  ann.leaves();
  first.resolve(undefined);
  await eventually(async () => (await storedIn(here)).length === 2);
  expect(await storedIn(here)).toEqual(["A1", "A2"]);
});

test("many large edits at once do not stop the room", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const first = Promise.withResolvers<undefined>();
  const text = "t".repeat(65_536);
  const large = Array.from({ length: 15 }, (_, index) => set("none", `f${index}`, text));

  here.answer(async (batch, really) => {
    await first.promise;

    return really(batch);
  });
  ann.edit(card);

  for (let number = 2; number <= 36; number += 1) {
    ann.edit(edit(`A${number}/x`, "ann", large));
  }

  first.resolve(undefined);
  await hears(ann, "A36 refused objectMissing");
  expect(ann.heard.at(-1)).toBe("A36 refused objectMissing");
  expect(here.problems).toEqual([]);
});
