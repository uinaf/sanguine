import { setImmediate } from "node:timers/promises";

import { expect, test } from "vite-plus/test";

import { create, edit, set } from "../../core/test/words.ts";
import { patience, unusedMs } from "../src/budget.ts";
import { becomes, hears, joined, newTab, openWorld, passesMs, type World } from "./harness.ts";
import { filled, openWith } from "./with-snapshots.ts";

const card = edit("A1/x", "ann", [create("card", { x: 0 })]);
const move = (number: number) => edit(`A${number}/x`, "ann", [set("card", "x", number)]);
const stateIn = (here: World) => () => here.rooms.state("canvas");

const claimsIn = ({ database }: World): number =>
  Number(database.prepare("SELECT fence FROM canvas").get()?.["fence"]);

async function whoAsks({ journal }: World): Promise<string> {
  const asked = await journal.claim("canvas", "the next server", "next");

  return asked.tag === "held" ? "held" : `free ${asked.wasFree}`;
}

test("a canvas that nobody uses for a minute leaves the memory, and opens again whole", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  ann.edit(card);
  await hears(ann, "A1 saved");
  await passesMs(here, 5 * unusedMs);
  expect(stateIn(here)(), "while somebody is there and does nothing").toBe("serving");
  ann.leaves();
  await passesMs(here, unusedMs - 1);
  expect(stateIn(here)(), "just before the minute is over").toBe("serving");
  await passesMs(here, 1);
  await becomes(stateIn(here), "closed");

  const bob = await joined(here, "B", { author: "bob" });

  await hears(bob, "entry 1 is A1");
  expect(bob.heard).toEqual(["welcome bob as B at 1", "entry 1 is A1"]);
  expect(here.problems).toEqual([]);
});

test("the next server gets an unused canvas at once, and its agents need not wait", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  ann.leaves();
  await passesMs(here, unusedMs);
  await becomes(stateIn(here), "closed");
  await passesMs(here, 1000);
  expect(here.clock.sleeping(), "nothing goes on for it").toEqual([]);
  expect(await whoAsks(here)).toBe("free true");
});

test("the minute begins again when somebody was there", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  ann.leaves();
  await passesMs(here, unusedMs - 1);

  const again = await joined(here, "A");

  await passesMs(here, unusedMs);
  expect(stateIn(here)(), "while she is back").toBe("serving");
  again.leaves();
  await passesMs(here, unusedMs - 1);
  expect(stateIn(here)(), "a minute after the first time").toBe("serving");
  await passesMs(here, 1);
  await becomes(stateIn(here), "closed");
  expect(claimsIn(here), "one room for all of it, given back once").toBe(2);
});

test("a canvas with an edit that is not stored yet stays until it is", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  let isDown = true;

  here.answer(async (batch, really) =>
    isDown ? { tag: "failed", reason: "unavailable" } : really(batch),
  );
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  ann.leaves();
  await passesMs(here, 5 * unusedMs);
  expect(stateIn(here)(), "after five minutes without the journal").toBe("waiting");
  isDown = false;
  await passesMs(here, patience.longestBetweenMs);
  await becomes(stateIn(here), "serving");
  await passesMs(here, unusedMs);
  await becomes(stateIn(here), "closed");
  expect(
    await here.journal.read({ canvas: "canvas", history: "history", log: "" }, 0),
  ).toMatchObject({ entries: { length: 1 } });
});

test("a canvas that everybody left while it opened does not stay", async () => {
  const here = openWorld();
  const gate = Promise.withResolvers<undefined>();

  here.beforeClaim(() => gate.promise.then(() => {}));

  const ann = newTab(here);

  ann.leaves();
  gate.resolve(undefined);
  await becomes(stateIn(here), "serving");
  await passesMs(here, unusedMs - 1);
  expect(stateIn(here)()).toBe("serving");
  await passesMs(here, 1);
  await becomes(stateIn(here), "closed");
});

test.each(Array.from({ length: 16 }, (_, turns) => turns))(
  "somebody who comes %i turns after the end began is in, with all edits in order",
  async (turns) => {
    const here = openWorld();
    const ann = await joined(here, "A");

    ann.leaves();
    await passesMs(here, unusedMs - 1);
    here.clock.pass(1);

    for (let turn = 0; turn < turns; turn += 1) {
      await Promise.resolve();
    }

    const again = await joined(here, "A");

    again.edit(card);
    again.edit(move(2));
    again.edit(move(3));
    await hears(again, "A3 saved");
    expect(again.savedAt).toEqual(["A1 at 1", "A2 at 2", "A3 at 3"]);
    await passesMs(here, 5000);
    expect(again.connection()).toBe("open");
    expect(here.problems).toEqual([]);
  },
);

/** A world in which the first canvas that is given back waits for `given`. */
function slowToGiveBack() {
  const given = Promise.withResolvers<undefined>();
  let ends = 0;

  const here = openWorld({}, undefined, {
    claims: (real) => ({
      ...real,
      open: async (...asked) => {
        const opened = await real.open(...asked);

        const end: typeof opened.kept.end = async (how) => {
          ends += 1;

          if (ends === 1) {
            await given.promise;
          }

          await opened.kept.end(how);
        };

        return { ...opened, kept: { ...opened.kept, end } };
      },
    }),
  });

  return {
    here,
    ends: () => ends,
    given: () => {
      given.resolve(undefined);
    },
  };
}

async function turns(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) {
    await setImmediate();
  }
}

test("who comes while the canvas is given back waits for that, and all get one next room", async () => {
  const { here, ends, given } = slowToGiveBack();
  const ann = await joined(here, "A");

  ann.leaves();
  await passesMs(here, unusedMs);
  await becomes(ends, 1);

  const comes = Promise.all([joined(here, "A"), joined(here, "B", { author: "bob" })]);

  await turns();
  expect(claimsIn(here), "nobody claims before the canvas is given back").toBe(1);
  given();

  for (const tab of await comes) {
    expect(tab.connection()).toBe("open");
  }

  expect(claimsIn(here), "one next room").toBe(3);
});

test("a server that stops waits until an unused canvas is given back", async () => {
  const { here, ends, given } = slowToGiveBack();
  const ann = await joined(here, "A");
  let isStopped = false;

  ann.leaves();
  await passesMs(here, unusedMs);
  await becomes(ends, 1);

  const stops = here.rooms.stop().then(() => {
    isStopped = true;
  });

  await turns();
  expect(isStopped, "while the canvas is given back").toBe(false);
  given();
  await stops;
  expect(await whoAsks(here)).toBe("free true");
});

test.each(["before", "after"] as const)(
  "reopen %s the end of an unused canvas in the same moment gives one next room",
  async (when) => {
    const here = openWorld();
    const ann = await joined(here, "A");

    ann.edit(card);
    await hears(ann, "A1 saved");
    ann.leaves();
    await passesMs(here, unusedMs - 1);

    const early = when === "before" ? here.rooms.reopen("canvas") : undefined;

    here.clock.pass(1);
    await early;

    if (when === "after") {
      await Promise.resolve();
      await here.rooms.reopen("canvas");
    }

    expect(stateIn(here)()).toBe("closed");

    const tabs = await Promise.all([joined(here, "A"), joined(here, "B", { author: "bob" })]);

    tabs[0].edit(move(2));
    await hears(tabs[1], "entry 2 is A2");
    expect(claimsIn(here), "one next room").toBe(3);
    expect(here.problems).toEqual([]);
  },
);

test("a server that stops does not wait for the minute, and stops while the canvas ends", async () => {
  const waits = openWorld();
  const ann = await joined(waits, "A");

  ann.leaves();
  await setImmediate();
  expect(waits.clock.sleeping()).toEqual([unusedMs]);
  await waits.stops();
  expect(waits.clock.sleeping()).toEqual([]);

  const ends = openWorld();

  (await joined(ends, "A")).leaves();
  await passesMs(ends, unusedMs - 1);
  ends.clock.pass(1);
  await ends.stops();
  expect(await whoAsks(ends)).toBe("free true");
  expect(ends.problems).toEqual([]);
});

test("a canvas stays while a snapshot of it is checked", async () => {
  const checked = Promise.withResolvers<undefined>();
  let checks = 0;

  const here = openWith({
    check: () => async () => {
      checks += 1;
      await checked.promise;

      return { outcome: { tag: "good" }, damaged: new Set() };
    },
  });

  const ann = await filled(here);

  await becomes(() => checks, 1);
  ann.leaves();
  await passesMs(here, 3 * unusedMs);
  expect(stateIn(here)()).toBe("serving");
  checked.resolve(undefined);
  await setImmediate();
  await passesMs(here, unusedMs);
  await becomes(stateIn(here), "closed");
  expect(here.problems).toEqual([]);
});

test("each use of the door for artifacts starts the minute again", async () => {
  const here = openWorld();
  const door = await here.rooms.door("canvas");

  await passesMs(here, unusedMs - 1);
  await door.renew();
  await passesMs(here, unusedMs - 1);
  await here.rooms.reached("canvas");
  await passesMs(here, unusedMs - 1);
  expect(door.isOpen()).toBe(true);
  await here.rooms.door("canvas");
  await passesMs(here, unusedMs - 1);
  expect(door.isOpen()).toBe(true);
  await passesMs(here, 1);
  await becomes(door.isOpen, false);
});

test("a host that takes unused canvases out of the memory itself keeps the room, without a timer", async () => {
  const here = openWorld({ keepsUnused: true });
  const ann = await joined(here, "A");

  ann.leaves();
  await setImmediate();
  expect(here.clock.sleeping()).toEqual([]);
  await passesMs(here, 5 * unusedMs);
  expect(stateIn(here)()).toBe("serving");
});

test.each([
  ["a person who only looks", "bob"],
  ["an agent", "bot for bob"],
])("%s keeps the canvas in the memory", async (_, author) => {
  const here = openWorld();

  await joined(here, "B", { author });
  await passesMs(here, 5 * unusedMs);
  expect(stateIn(here)()).toBe("serving");
  expect(claimsIn(here)).toBe(1);
});
