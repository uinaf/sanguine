import { setImmediate } from "node:timers/promises";
import { queryObjects } from "node:v8";

import { expect, test } from "vite-plus/test";

import { create, edit } from "../../core/test/words.ts";
import { becomes, joined, newTab, openWorld, reacts, type Tab, type World } from "./harness.ts";

type Step = (here: World, time: number) => Promise<void>;

const times = 200;

async function countObjects(): Promise<number> {
  await setImmediate();

  return queryObjects(Object, { format: "count" });
}

async function staysEachTime(here: World, step: Step): Promise<number> {
  let before = 0;

  for (let time = 0; time < 2 * times; time += 1) {
    if (time === times) {
      before = await countObjects();
    }

    await step(here, time);
    here.batches.length = 0;
    here.problems.length = 0;
  }

  return Math.max(0, Math.round(((await countObjects()) - before) / times));
}

async function welcomed(here: World, clientId: string, canvas?: string): Promise<Tab> {
  const tab = newTab(here, "ann", canvas);

  here.clients.add(clientId);
  tab.say({ case: "hello", value: { protocol: 1, clientId, historyId: "", position: 0 } });
  await reacts(tab);

  if (tab.heard[0] !== `welcome ann as ${clientId} at 0`) {
    throw new Error(`the page is not welcome: ${tab.heard.join(", ")}`);
  }

  return tab;
}

test.each<[string, Step]>([
  [
    "was welcomed",
    async (here, time) => {
      const tab = await welcomed(here, `P${time}`);

      tab.leaves();
    },
  ],
  [
    "left at once",
    async (here) => {
      newTab(here).leaves();
    },
  ],
  [
    "said nothing",
    async (here) => {
      const tab = newTab(here);

      await setImmediate();
      tab.leaves();
    },
  ],
  [
    "sent a damaged message",
    async (here) => {
      const tab = newTab(here);

      tab.sayBytes(new Uint8Array([255]));
      await reacts(tab);
    },
  ],
  [
    "came back on a new connection",
    async (here) => {
      await welcomed(here, "P");
    },
  ],
  [
    "does not take a message",
    async (here) => {
      const tab = newTab(here);

      tab.breaks();
      tab.say({
        case: "hello",
        value: { protocol: 1, clientId: "", historyId: "", position: 0 },
      });
      await reacts(tab);
    },
  ],
])("an open room keeps nothing of a page that %s", async (_, visit) => {
  const here = openWorld();

  await joined(here, "A");
  expect(await staysEachTime(here, visit), "objects for each page").toBe(0);
  expect(here.rooms.state("canvas")).toBe("serving");
});

test.each<[string, Step]>([
  [
    "lost its claim",
    async (here, time) => {
      const canvas = `canvas ${time}`;

      here.answer(async () => ({ tag: "fenced", fence: 2 }));

      const tab = await welcomed(here, "A", canvas);

      tab.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
      await becomes(tab.connection, "closed");
      await becomes(() => here.rooms.state(canvas), "closed");
    },
  ],
  [
    "did not open",
    async (here, time) => {
      here.beforeClaim(async () => {
        throw new Error("the database does not answer");
      });
      await reacts(newTab(here, "ann", `canvas ${time}`));
    },
  ],
])("a server keeps nothing of a canvas whose room %s", async (_, visit) => {
  expect(await staysEachTime(openWorld(), visit), "objects for each canvas").toBe(0);
});
