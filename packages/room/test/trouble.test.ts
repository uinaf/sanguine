import type { Answer } from "@sanguine.build/journal";
import { expect, test } from "vite-plus/test";

import { create, edit, readEntries, set } from "../../core/test/words.ts";
import { patience } from "../src/commit.ts";
import { hears, joined, openWorld, settle, type World } from "./harness.ts";

const card = edit("A1/x", "ann", [create("card", { x: 0 })]);
const failed: Answer = { tag: "failed", reason: "unavailable" };
const tooLarge: Answer = { tag: "failed", reason: "too_large" };

async function wait(here: World, ms: number, stepMs: number): Promise<void> {
  for (let passed = 0; passed < ms; passed += stepMs) {
    await settle();
    here.clock.pass(stepMs);
  }

  await settle();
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
  expect(here.problems.map(({ message }) => message)).toEqual([
    "a connection did not take a message",
  ]);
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
  await settle();
  ann.edit(edit("A2/x", "ann", [create("note")]));
  ann.edit(edit("A3/x", "ann", [set("card", "x", 1)]));
  first.resolve(undefined);
  await settle();
  ann.edit(edit("A4/x", "ann", [set("note", "x", 2)]));
  await wait(here, 20_000, patience.longestBetweenMs);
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
  await settle();
  ann.edit(edit("A2/x", "ann", [set("card", "x", 1)]));
  ann.edit(edit("A3/x", "ann", [set("card", "x", 2)]));
  first.resolve(undefined);
  await wait(here, 20_000, patience.longestBetweenMs);
  expect(answersIn(ann.heard)).toEqual(["A1 saved", "A2 saved", "A3 saved"]);
});

test("an edit is not refused when another owner has written, because it may be stored", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.answer(async () => ({ tag: "conflict", head: 1 }));
  ann.edit(card);
  await wait(here, 20_000, patience.longestBetweenMs);
  expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);
});

test("a journal that fails for one second costs nobody an edit", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  let isFailing = true;

  here.answer(async (batch, really) => (isFailing ? failed : really(batch)));
  ann.edit(card);
  await wait(here, 1000, 50);
  isFailing = false;
  await wait(here, 5000, 50);
  expect(answersIn(ann.heard)).toEqual(["A1 saved"]);
});

test("ten seconds after an outage of ten minutes, the edit is saved", async () => {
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
  await wait(here, 600_000, 1000);
  isDown = false;
  await wait(here, 10_000, 1000);
  expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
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
  await settle();
  ann.edit(edit("A2/x", "ann", [set("card", "x", 1)]));
  ann.leaves();
  first.resolve(undefined);
  await settle();

  const reading = await here.journal.read("canvas", "history", 0);
  const entries = reading.tag === "entries" ? reading.entries.map(({ entry: each }) => each) : [];

  expect(readEntries(entries).map(({ editNumber }) => editNumber)).toEqual([1, 2]);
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
  await settle();

  for (let number = 2; number <= 36; number += 1) {
    ann.edit(edit(`A${number}/x`, "ann", large));
  }

  first.resolve(undefined);
  await hears(ann, "A36 refused objectMissing");
  expect(ann.heard.at(-1)).toBe("A36 refused objectMissing");
  expect(here.problems).toEqual([]);
});
