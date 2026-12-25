import { setImmediate } from "node:timers/promises";

import { expect, test } from "vite-plus/test";

import { set } from "../../core/test/words.ts";
import { keptEachTime } from "../../room/test/kept.ts";
import { lookMs, patience } from "../src/budget.ts";
import {
  card,
  entries,
  liveTab,
  newPage,
  numberIn,
  refused,
  sees,
  welcome,
  work,
} from "./harness.ts";

async function happens(isTrue: () => boolean): Promise<void> {
  const deadline = performance.now() + 5000;

  while (!isTrue()) {
    if (performance.now() > deadline) {
      throw new Error("it does not happen");
    }

    await setImmediate();
  }
}

test("an open page keeps nothing of a look for closed tabs", async () => {
  const { client, clock, line } = await newPage({ records: new Map(), locks: new Set() });
  const server = await line(0);

  server.tell(welcome(1));
  server.tell(entries(0, card));
  await sees(() => client.picture().connection, "live");

  const kept = await keptEachTime(async () => {
    server.tell({ case: "pong", value: {} });
    clock.pass(lookMs);
    await happens(() => clock.sleeping().includes(lookMs));
  });

  expect(kept, "objects for each look").toBe(0);
});

test("an open tab keeps nothing of a refused edit that the person has seen", async () => {
  const { client, clock, device, server } = await liveTab();

  const kept = await keptEachTime(async () => {
    const number = numberIn(await client.add(work([set("card", "x", 1)])));
    const list = () => client.picture().list;

    await happens(() => server.said.length > 0);
    server.tell(refused(number, "objectMissing"));
    await happens(() => list().every(({ state }) => state === "refused"));
    await client.seen(list()[0]?.key ?? "");
    clock.pass(patience.answerMs);
    server.said.length = 0;
    device.events.length = 0;
  });

  expect(kept, "objects for each edit").toBe(0);
});
