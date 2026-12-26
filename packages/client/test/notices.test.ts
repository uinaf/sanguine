import { setImmediate } from "node:timers/promises";

import { afterEach, expect, test, vi } from "vite-plus/test";

import { bytesOf, created, entry, newCore, set } from "../../core/test/words.ts";
import { patience } from "../src/budget.ts";
import {
  answer,
  card,
  entries,
  listOf,
  liveTab,
  type LiveTab,
  newDevice,
  reconnected,
  refused,
  sees,
  sightsOf,
  taken,
  welcome,
  wordsOf,
  work,
  keyFor,
} from "./harness.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

const keptIn = ({ device }: LiveTab): Array<string> =>
  (device.kept?.edits ?? []).map(({ edit, state }) => `${edit.number} ${state}`);

test("the page hears of every change of the list", async () => {
  const tab = await liveTab();
  const { client, device, server } = tab;
  const sights = sightsOf(tab);
  const write = Promise.withResolvers<void>();
  const last = () => sights.at(-1);

  device.slow = write.promise;

  const change = client.add(work([set("card", "x", 64)]));

  await sees(last, "new/1 waiting", "while the device writes");
  write.resolve();
  await change;
  expect(last(), "after the write").toBe("A/1 waiting");
  server.tell(refused(1, "unavailable"));
  await taken(tab);
  expect(last(), "after a refusal").toBe("A/1 refused");
  await client.seen(keyFor("A/1"));
  expect(last(), "once the person has seen it").toBe("");
  device.isFull = true;
  await expect(client.add(work([set("card", "x", 65)]))).rejects.toThrow("the device did not keep");
  await sees(last, "new/2 refused", "after a write that failed");
  await client.seen("new/2");
  expect(last(), "once the person has seen that").toBe("");
});

test("the list keeps its order when an edit ends before the picture can change", async () => {
  let isLost = false;

  const tab = await liveTab(newDevice(), async () => {
    const core = await newCore();

    return {
      ...core,
      step: (input) => {
        if (isLost) {
          throw new Error("the core is lost");
        }

        return core.step(input);
      },
    };
  });

  await tab.client.add(work([set("card", "x", 64)]));
  await tab.client.add(work([set("card", "y", 1)]));

  const sights = sightsOf(tab);

  isLost = true;
  tab.server.tell(refused(1, "unavailable"));
  await taken(tab);
  expect(new Set(sights)).toEqual(new Set(["A/1 waiting, A/2 waiting"]));
  isLost = false;

  const again = await reconnected(tab);

  again.tell(welcome(1));
  again.tell(entries(0, card));
  await taken(tab);
  expect(sights.at(-1)).toBe("A/1 refused, A/2 waiting");
});

test("a mistake of the page does not end the connection", async () => {
  const tab = await liveTab();
  const queue = globalThis.queueMicrotask;
  const mistakes: Array<string> = [];

  vi.stubGlobal("queueMicrotask", (work: () => void) => {
    queue(() => {
      try {
        work();
      } catch (error) {
        mistakes.push(String(error));
      }
    });
  });
  tab.watchers.push(() => {
    throw new Error("the page made a mistake");
  });
  tab.server.tell(entries(1, bytesOf(entry("S2/s", "ann", [created("second")]))));
  await taken(tab);
  expect(tab.client.picture().connection).toBe("live");
  expect(mistakes).toContain("Error: the page made a mistake");
  expect(Object.keys(tab.shows())).toEqual(["card", "second"]);
  await tab.client.add(work([set("card", "x", 64)]));
  expect(wordsOf(tab.server)).toEqual(["hello", "edit 1"]);
});

test("a tab is closed only when nothing writes to the device any more", async () => {
  const { client, device } = await liveTab();
  const write = Promise.withResolvers<void>();
  const asked = device.asked + 1;
  let state = "it closes";

  device.slow = write.promise;

  const change = client.add(work([set("card", "x", 64)]));

  await sees(() => device.asked, asked);

  const closing = client.close().then(() => {
    state = `it is closed, and the device has ${device.kept?.edits.length} edits`;
  });

  await setImmediate();
  expect(state, "while the device writes").toBe("it closes");
  write.resolve();
  await Promise.all([change, closing]);
  expect(state, "after the write").toBe("it is closed, and the device has 1 edits");
});

test("a tab is not stuck after one failure", async () => {
  let isFull = false;
  let tries = 0;

  const tab = await liveTab(newDevice(), async () => {
    tries += 1;

    if (isFull) {
      throw new Error("no memory for a core");
    }

    return newCore();
  });

  isFull = true;
  tab.server.tell(entries(7, card));
  await taken(tab);
  tries = 0;
  tab.clock.pass(patience.longestPauseMs);
  await sees(() => tries, 1);
  await taken(tab);
  expect(tab.client.picture().isStuck ? "stuck" : "goes on").toBe("goes on");
  isFull = false;

  const again = await reconnected(tab);

  again.tell(welcome(1));
  again.tell(entries(0, card));
  await taken(tab);
  expect(tab.client.picture().connection).toBe("live");
});

test("the developer hears of a note that the device did not take", async () => {
  const tab = await liveTab();

  await tab.client.add(work([set("card", "x", 64)]));
  tab.device.isFull = true;
  tab.server.tell(answer(1, { case: "saved", value: { position: 2 } }));
  await taken(tab);
  expect(listOf(tab)).toEqual(["A/1 saved"]);
  expect(tab.problems).toEqual([
    "the device did not take a note, and the next one brings it: the device is full",
  ]);
  expect(keptIn(tab)).toEqual(["1 sent"]);
  tab.device.isFull = false;
  await tab.client.add(work([set("card", "x", 65)]));
  expect(keptIn(tab)).toEqual(["1 saved", "2 sent"]);
});

test("the developer hears of an edit that was not sent, and it goes out later", async () => {
  const tab = await liveTab();

  tab.server.isBroken = true;
  await tab.client.add(work([set("card", "x", 64)]));
  expect(tab.server.state).toBe("closed");
  expect(keptIn(tab)).toEqual(["1 sent"]);
  expect(tab.problems).toEqual(["an edit was not sent: the socket is broken"]);
  tab.clock.pass(patience.longestPauseMs);
  await sees(() => tab.lines.slice(1).map(wordsOf), [["hello"]]);
  tab.lines[1]?.tell(welcome(1));
  await taken(tab);
  expect(tab.lines.slice(1).map(wordsOf)).toEqual([["hello", "edit 1"]]);
});
