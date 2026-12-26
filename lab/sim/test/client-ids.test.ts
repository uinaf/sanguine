import { expect, test } from "vite-plus/test";

import { senderOf } from "../../../packages/core/test/words.ts";
import { watchClientIds } from "../src/client-ids.ts";
import { fixed } from "../src/fixed.ts";
import { runStory } from "../src/world.ts";
import { module } from "./run.ts";

const { sender } = senderOf("ann");
const never = async (): Promise<never> => new Promise(() => {});

function watching(knows: () => Promise<boolean>) {
  const time = { now: 0, standstills: 0 };

  return {
    time,
    ...watchClientIds(
      { knows, remember: never },
      () => time.now,
      () => time.standstills,
    ),
  };
}

test("a page may be sent away only when its own question has waited for 5 seconds, and once", () => {
  const { time, clients, gaveUp } = watching(never);

  void clients.knows("canvas", "A", sender);
  time.now = 4999;
  expect(gaveUp("canvas"), "too early").toBeUndefined();
  time.now = 5000;
  expect(gaveUp("another"), "of another canvas").toBeUndefined();
  expect(gaveUp("canvas")).toBe("knows");
  expect(gaveUp("canvas"), "a second time").toBeUndefined();
});

test("a question that waits for longer explains nothing, unless its server stood still", () => {
  const { time, clients, gaveUp } = watching(never);

  void clients.knows("canvas", "A", sender);
  time.now = 5001;
  expect(gaveUp("canvas")).toBeUndefined();
  time.standstills = 1;
  expect(gaveUp("canvas")).toBe("knows");
});

test("the time of the first question counts for the second one of the same page", async () => {
  const { time, clients, gaveUp } = watching(async () => {
    time.now = 3000;

    return false;
  });

  expect(await clients.knows("canvas", "A", sender)).toBe(false);
  void clients.remember("canvas", "B", sender);
  time.now = 5000;
  expect(gaveUp("canvas")).toBe("remember");
});

test.each([
  ["a page whose client id is found too late comes again, and its edit is stored once", "knows"],
  [
    "a page whose new client id is stored too late comes again, and its edit is stored once",
    "remember",
  ],
])("%s: the story meets a late answer to `%s`", async (name, call) => {
  const story = fixed.find((each) => each.name === name)?.story;

  if (story === undefined) {
    throw new Error(`there is no story "${name}"`);
  }

  const counts = new Map<string, number>();
  const { troubles } = await runStory(story, { module, counts });

  expect(troubles).toEqual([]);
  expect(counts.get(`page sent away, no answer to ${call}`)).toBeGreaterThan(0);
  expect(counts.get("journal: client id answers late")).toBeGreaterThan(0);
});
