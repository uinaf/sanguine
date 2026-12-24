import { expect, test } from "vite-plus/test";

import { hears, newTab, openWorld, passUntil, type Tab, until, type World } from "./harness.ts";

test.each<[string, (here: World, tab: Tab) => Promise<void>]>([
  ["hears", (_, tab) => hears(tab, "A1 saved", 50)],
  ["passUntil", (here, tab) => passUntil(here, tab, "A1 saved", 50)],
  ["until", (_, { heard }) => until(heard, "A1 saved", 50)],
])("%s fails when only a longer line has the words", async (_, wait) => {
  const here = openWorld();
  const tab: Tab = { ...newTab(here), heard: ["AA1 saved"] };

  await expect(wait(here, tab)).rejects.toThrow('nobody heard exactly "A1 saved"');
});
