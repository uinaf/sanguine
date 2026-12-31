import { expect, test } from "vite-plus/test";

import { create, edit, from } from "../../core/test/words.ts";
import { setbacks } from "../src/budget.ts";
import { countSetbacks } from "../src/setbacks.ts";
import { eventually, hears, joined, newTab, openWorld, restore } from "./harness.ts";
import { messagesIn } from "./with-snapshots.ts";

function counted() {
  const alerts: Array<string> = [];
  let now = 0;

  const restored = countSetbacks({ now: () => now }, (canvas, { message }) => {
    alerts.push(`${now / 1000} ${canvas} ${/history "(.*?)"/.exec(message)?.[1]}`);
  });

  return {
    alerts,
    at: (seconds: number, canvas = "one", history = `h${seconds}`) => {
      now = seconds * 1000;
      restored(canvas, history);
    },
  };
}

test.each([
  ["two in a minute", [0, 1], []],
  ["the third just within a minute", [0, 30, 59.999], ["59.999 one h59.999"]],
  ["the third after a whole minute", [0, 30, 60], []],
  ["three in a minute that began later", [0, 50, 70, 80], ["80 one h80"]],
  ["one each half minute", [0, 30, 60, 90, 120], []],
  ["ten at once", [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], ["2 one h2"]],
  [
    "one each 10 seconds",
    [0, 10, 20, 30, 40, 50, 60, 70, 79.999, 80],
    ["20 one h20", "80 one h80"],
  ],
  ["two after a quiet minute", [0, 1, 2, 62, 63], ["2 one h2"]],
  ["three after a quiet minute", [0, 1, 2, 62, 63, 64], ["2 one h2", "64 one h64"]],
  ["a clock that goes back", [100, 101, 102, 5, 6, 7], ["102 one h102", "7 one h7"]],
])("%s", (_, times, expected) => {
  const { at, alerts } = counted();

  for (const seconds of times) {
    at(seconds);
  }

  expect(alerts).toEqual(expected);
});

test("each canvas counts for itself", () => {
  const { at, alerts } = counted();

  for (const seconds of [0, 1, 2]) {
    at(seconds, "one");
    at(seconds, "other");
    at(seconds + 0.5, `once ${seconds}`);
  }

  expect(alerts).toEqual(["2 one h2", "2 other h2"]);
});

test("the operator hears of the third restore in a minute, with the history that the room had", async () => {
  const here = openWorld();
  const heard: Array<number> = [];

  for (let round = 1; round <= setbacks.times + 2; round += 1) {
    here.reads(async (place, after, really) => {
      here.reads((...asked) => really(asked[0], asked[1]));
      restore(here, 0, `history ${round + 1}`);

      return really(place, after);
    });

    const ann = newTab(here);

    await eventually("a room that steps down", () => ann.connection() === "closed");
    expect(ann.heard).toEqual([]);
    heard.push(here.problems.length);
    here.clock.pass(1000);
  }

  expect(heard).toEqual([0, 0, 1, 1, 1]);
  expect(messagesIn(here)).toEqual([expect.stringContaining('from the history "history 3"')]);

  const ann = await joined(here, "A");

  ann.edit(from(`history ${setbacks.times + 3}`, edit("A1/x", "ann", [create("card")])));
  await hears(ann, "A1 saved");
});
