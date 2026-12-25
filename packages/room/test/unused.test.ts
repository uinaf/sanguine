import { openSqliteJournal } from "@sanguine.build/journal/sqlite";
import { expect, test } from "vite-plus/test";

import { create, edit, newCore, set } from "../../core/test/words.ts";
import { unusedMs } from "../src/budget.ts";
import { openRoom } from "../src/room.ts";
import { newTraps } from "../src/traps.ts";
import { becomes, hears, joined, newTab, openWorld, settle, type World } from "./harness.ts";

const card = edit("A1/x", "ann", [create("card", { x: 0 })]);
const stateIn = (here: World) => () => here.rooms.state("canvas");

async function passes(here: World, ms: number): Promise<void> {
  here.clock.pass(ms);
  await settle();
}

test("a canvas that nobody uses for a minute leaves the memory, and opens again whole", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  ann.edit(card);
  await hears(ann, "A1 saved");
  await passes(here, 10 * unusedMs);
  expect(here.rooms.state("canvas"), "while a person is here").toBe("serving");
  ann.leaves();
  await passes(here, unusedMs - 1);
  expect(here.rooms.state("canvas"), "just before the minute is over").toBe("serving");
  await passes(here, 1);
  expect(here.rooms.state("canvas"), "after the minute").toBe("closed");

  const bob = await joined(here, "B", { author: "bob" });

  await hears(bob, "entry 1 is A1");
  expect(bob.heard).toEqual(["welcome bob as B at 1", "entry 1 is A1"]);
  expect(here.problems).toEqual([]);
});

test("the minute begins again when somebody was there", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  ann.leaves();
  await passes(here, unusedMs - 1);

  const again = await joined(here, "A");

  await passes(here, unusedMs);
  expect(here.rooms.state("canvas"), "while the person is back").toBe("serving");
  again.leaves();
  await passes(here, unusedMs - 1);
  expect(here.rooms.state("canvas"), "a minute after the first time").toBe("serving");
  await passes(here, 1);
  expect(here.rooms.state("canvas"), "a minute after the last time").toBe("closed");
});

test("a canvas with an edit that is not stored yet stays, and its minute begins after that", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const stored = Promise.withResolvers<undefined>();
  let isDown = true;

  here.answer(async (batch, really) => {
    if (isDown) {
      return { tag: "failed", reason: "unavailable" };
    }

    await stored.promise;

    return really(batch);
  });
  ann.edit(card);
  ann.leaves();

  for (let minute = 0; minute < 10; minute += 1) {
    await passes(here, unusedMs);
  }

  expect(here.rooms.state("canvas"), "after ten minutes without the journal").toBe("waiting");
  isDown = false;
  here.clock.pass(unusedMs);
  stored.resolve(undefined);
  await becomes(stateIn(here), "serving");
  await passes(here, unusedMs - 1);
  expect(here.rooms.state("canvas"), "just before the minute is over").toBe("serving");
  await passes(here, 1);
  expect(here.rooms.state("canvas"), "a minute after the edit").toBe("closed");
  expect(await here.journal.read("canvas", "history", 0)).toMatchObject({ entries: { length: 1 } });
});

test("a canvas that everybody left while it opened does not stay", async () => {
  const here = openWorld();
  const gate = Promise.withResolvers<undefined>();

  here.beforeClaim(() => gate.promise.then(() => {}));

  const ann = newTab(here);

  ann.leaves();
  gate.resolve(undefined);
  await becomes(stateIn(here), "serving");
  await passes(here, unusedMs - 1);
  expect(here.rooms.state("canvas"), "just before the minute is over").toBe("serving");
  await passes(here, 1);
  expect(here.rooms.state("canvas"), "after the minute").toBe("closed");
});

test.each(Array.from({ length: 12 }, (_, turns) => turns))(
  "somebody who comes %i turns after the end of an unused canvas is in, with all edits in order",
  async (turns) => {
    const here = openWorld();
    const ann = await joined(here, "A");

    ann.leaves();
    here.clock.pass(unusedMs);

    for (let turn = 0; turn < turns; turn += 1) {
      await Promise.resolve();
    }

    const again = newTab(here);

    again.say({
      case: "hello",
      value: { protocol: 1, clientId: "A", historyId: "history", position: 0 },
    });
    await hears(again, "welcome ann as A at 0");
    again.edit(card);
    again.edit(edit("A2/x", "ann", [set("card", "x", 1)]));
    again.edit(edit("A3/x", "ann", [set("card", "x", 2)]));
    await hears(again, "A3 saved");
    expect(again.savedAt).toEqual(["A1 at 1", "A2 at 2", "A3 at 3"]);
    expect(again.connection()).toBe("open");
  },
);

test("a server that closes does not wait for the end of an unused canvas", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  ann.leaves();
  expect(here.clock.sleeping()).toEqual([unusedMs]);
  here.rooms.close();
  await settle();
  expect(here.clock.sleeping()).toEqual([]);
});

test("a room that ended stays so when the journal answers late, and says nothing more", async () => {
  const here = openWorld();
  const stored = Promise.withResolvers<undefined>();
  const heard: Array<Uint8Array> = [];

  const journal = openSqliteJournal(here.database, () => "history");

  const room = await openRoom(
    "other",
    {
      journal: {
        ...journal,
        commit: async (batch) => {
          await stored.promise;

          return journal.commit(batch);
        },
      },
      clients: { knows: async () => true, remember: async () => {} },
      openCore: newCore,
      newId: () => "id",
      clock: here.clock,
      report: () => {},
    },
    newTraps(async () => {}),
  );

  const { say, connection } = newTab(
    {
      ...here,
      rooms: {
        ...here.rooms,
        join: (_, peer) => room.join({ ...peer, send: (bytes) => heard.push(bytes) }),
      },
    },
    "ann",
    "other",
  );

  say({ case: "hello", value: { protocol: 1, clientId: "A", historyId: "", position: 0 } });
  await becomes(() => heard.length, 1);
  say({ case: "edit", value: card.edit });
  await becomes(room.state, "waiting");
  room.stepDown();

  const before = heard.length;

  expect([room.state(), connection()]).toEqual(["stepped down", "closed"]);
  stored.resolve(undefined);
  await settle();
  expect(room.state()).toBe("stepped down");
  expect(heard).toHaveLength(before);
});
