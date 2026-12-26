import type { ClientMessageKind } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  asks,
  bytesOf,
  create,
  created,
  edit,
  entry,
  nameOfAuthor,
  readEntries,
  seenUpTo,
  set,
  startRun,
} from "../../core/test/words.ts";
import { newTimes } from "../src/times.ts";
import { hears, joined, newTab, openWorld, reacts, type World } from "./harness.ts";

const stored = ({ batches }: World) => readEntries(batches.flatMap(({ entries }) => entries));
const moveTo = (x: number) => edit(`A${x}/x`, "ann", [set("card", "x", x)]);

test("the time of an entry comes from the clock, and stays when the clock jumps back", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  for (const [index, time] of [5000, 2000, 4999, 5001].entries()) {
    here.clock.jump(time);
    ann.edit(index === 0 ? edit("A1/x", "ann", [create("card")]) : moveTo(index + 1));
    await hears(ann, `A${index + 1} saved`);
  }

  expect(stored(here).map(({ savedAt }) => savedAt)).toEqual([5000, 5000, 5000, 5001]);
});

test("a new owner with a slower clock goes on after the time of the last entry", async () => {
  const here = openWorld();

  const older = [created("card"), created("other")].map((change, index) => ({
    ...entry(`S${index + 1}/s`, "bot", [change]),
    savedAt: 7000 + index,
  }));

  await here.another(async (owner) => {
    await here.journal.commit({
      ...{ ...owner, log: "", expectedHead: 0, batchId: "old" },
      entries: older.map(bytesOf),
    });
  });
  here.clock.jump(3000);

  const ann = await joined(here, "A");

  ann.edit(moveTo(1));
  await hears(ann, "A1 saved");
  expect(stored(here).map(({ savedAt }) => savedAt)).toEqual([7001]);
});

test("a clock before 1970 or between two milliseconds gives a time that can be stored", () => {
  expect([-5, 0, 0.5, 1.9, 2.5].map((now) => newTimes(() => now, undefined)())).toEqual([
    1, 1, 1, 1, 2,
  ]);
});

test("the room says who wrote an edit, and in which run an agent did", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const agent = await joined(here, "bob", { author: "bot for ann" });

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(ann, "A1 saved");
  agent.edit(asks("bob1/x", "bot for ann", startRun()));
  await hears(agent, "bob1 saved");
  agent.edit(seenUpTo(2, edit("bob2/x", "bot 2/ann", [set("card", "x", 1)])));
  agent.edit(seenUpTo(2, edit("bob3/x", "bot 1/ann", [set("card", "x", 2)])));
  await hears(agent, "bob3 refused runEnded");
  expect(agent.heard[0]).toBe("welcome bot for ann as bob at 0");
  expect(stored(here).map(({ writers }) => writers.map(nameOfAuthor))).toEqual([
    ["ann"],
    ["bot 2/ann"],
    ["bot 2/ann", "ann"],
  ]);
});

test("a client of the first protocol does not come in", async () => {
  const here = openWorld();
  const old = newTab(here);

  const hello: ClientMessageKind = {
    case: "hello",
    value: {
      protocol: 1,
      clientId: "",
      historyId: "",
      position: 0,
      pass: "",
      page: new Uint8Array(16),
    },
  };

  old.say(hello);
  await reacts(old);
  expect(old.heard.filter((line) => line.startsWith("welcome"))).toEqual([]);
  expect(old.connection()).toBe("closed");
});
