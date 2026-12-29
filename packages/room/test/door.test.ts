import type { Answer } from "@sanguine.build/journal";
import { expect, test } from "vite-plus/test";

import { create, edit } from "../../core/test/words.ts";
import { claims, patience, unusedMs } from "../src/budget.ts";
import type { Door, Sending } from "../src/rooms.ts";
import {
  hears,
  joined,
  openWorld,
  passesMs,
  pauses,
  settle,
  until,
  type World,
} from "./harness.ts";

const card = edit("A1/x", "ann", [create("card", { x: 0 })]);

const saveOf = (position: number): Sending => ({
  log: "page",
  expectedHead: position - 1,
  entry: new Uint8Array([position]),
  edit: {
    ...{ madeAt: 0, random: new Uint8Array(16).fill(position), position },
    digest: new Uint8Array(32).fill(position),
  },
});

const stateOf = ({ ended, isOpen }: Door): string =>
  `the door is ${isOpen() ? "open" : "closed"}, and its room ${ended.aborted ? "has ended" : "goes on"}`;

const isWorking = "the door is open, and its room goes on";
const isOver = "the door is closed, and its room has ended";

const from = (log: string) => ({ canvas: "canvas", log, history: "history" });

async function savedIn({ journal }: World): Promise<Array<number | undefined>> {
  const reading = await journal.read(from("page"), 0);

  return reading.tag === "entries" ? reading.entries.map(({ entry }) => entry[0]) : [];
}

test("a save goes into the log of its artifact, and the journal knows it by its id", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const door = await here.rooms.door("canvas");

  expect(await door.send(saveOf(1))).toBe("stored");
  expect(await door.send(saveOf(2))).toBe("stored");
  ann.edit(card);
  await hears(ann, "A1 saved");

  expect(await savedIn(here)).toEqual([1, 2]);
  expect(ann.savedAt, "the log of the canvas").toEqual(["A1 at 1"]);

  const { random, digest } = saveOf(2).edit;
  const found = await here.journal.find(from("page"), [{ madeAt: 0, random }]);

  expect(found).toEqual({ tag: "found", head: 2, start: 1, edits: [{ position: 2, digest }] });
});

test("a save is on its way as soon as it is sent, so that nothing closes the door in between", async () => {
  const here = openWorld();
  const door = await here.rooms.door("canvas");
  const sent = door.send(saveOf(1));

  expect(here.batches).toHaveLength(1);
  expect(await sent).toBe("stored");
});

test("a save whose answer is lost goes again as the same batch, and is stored once", async () => {
  const here = openWorld();
  const door = await here.rooms.door("canvas");

  here.answer(async (batch, really) => {
    const answer = await really(batch);

    return here.batches.length === 1 ? { tag: "unknown" } : answer;
  });

  const sent = door.send(saveOf(1));

  await expect.poll(() => here.clock.sleeping()).toContain(patience.betweenMs);
  here.clock.pass(patience.betweenMs);

  expect(await sent).toBe("stored");
  expect(here.batches[1]).toEqual(here.batches[0]);
  expect(await savedIn(here)).toEqual([1]);
});

test("a save that waits for the journal holds up no edit", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const door = await here.rooms.door("canvas");
  const { promise: answered, resolve: answer } = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    if (batch.log === "page") {
      await answered;
    }

    return really(batch);
  });

  const sent = door.send(saveOf(1));

  ann.edit(card);
  await hears(ann, "A1 saved");
  expect(await savedIn(here), "while the save waits").toEqual([]);
  answer(undefined);
  expect(await sent).toBe("stored");
});

test("a canvas that nobody uses stays while a save waits for the journal, and leaves the memory after it", async () => {
  const here = openWorld();
  const door = await here.rooms.door("canvas");
  let isDown = true;

  here.answer(async (batch, really) =>
    isDown ? { tag: "failed", reason: "unavailable" } : really(batch),
  );

  const sent = door.send(saveOf(1));

  await passesMs(here, 3 * unusedMs);
  expect(stateOf(door)).toBe(isWorking);
  isDown = false;
  await passesMs(here, patience.longestBetweenMs);
  expect(await sent).toBe("stored");
  await passesMs(here, unusedMs - 1);
  expect(stateOf(door), "just before the minute after it is over").toBe(isWorking);
  await passesMs(here, unusedMs);
  await expect.poll(() => stateOf(door)).toBe(isOver);
  expect(await savedIn(here)).toEqual([1]);
});

test("a save that is too large is not stored, and the room goes on", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const door = await here.rooms.door("canvas");
  const tooLarge: Answer = { tag: "failed", reason: "too_large" };

  here.answer(async (batch, really) => (batch.log === "page" ? tooLarge : really(batch)));

  expect(await door.send(saveOf(1))).toBe("too large");
  await door.renew();
  expect(stateOf(door), "after the question").toBe(isWorking);
  ann.edit(card);
  await hears(ann, "A1 saved");
});

test.each<[string, (door: Door) => Promise<string | void>]>([
  ["sends a save", (door) => door.send(saveOf(1))],
  ["asks for its claim", (door) => door.renew()],
])("a room that lost its canvas ends when it %s", async (_, act) => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const door = await here.rooms.door("canvas");

  await here.another();
  expect(stateOf(door), "before it knows").toBe(isWorking);
  await act(door);

  expect(stateOf(door)).toBe(isOver);
  await until(ann.heard, "reconnect");
  expect(await savedIn(here)).toEqual([]);
  expect(await door.send(saveOf(1)), "a later save at the same door").toBe("stepped down");
});

test("a server that stops gives no answer to a save that waits, and takes no other one", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const door = await here.rooms.door("canvas");

  here.answer(async () => ({ tag: "unknown" }));

  const sent = door.send(saveOf(1));

  await pauses(here, ann);
  await here.stops();

  expect(await sent).toBe("stepped down");
  expect(stateOf(door)).toBe(isOver);

  let claims = 0;

  here.beforeClaim(async () => {
    claims += 1;
  });

  const later = here.rooms.door("canvas").then(stateOf, String);

  expect(await later, "a later save").toBe("Error: the server is closed");
  expect(claims, "claims that would take the canvas from the next server").toBe(0);
});

test.each<[string, string, (here: World) => Promise<void> | void]>([
  ["the server closes", "Error: the server is closed", ({ rooms }) => void rooms.stop()],
  [
    "another server takes the canvas",
    'Error: the room "canvas" ended while it opened',
    ({ another }) => another(),
  ],
])("no door opens when %s while the room opens", async (_, expected, happens) => {
  const here = openWorld();

  here.reads(async (place, after, really) => {
    await happens(here);

    return really(place, after);
  });

  expect(await here.rooms.door("canvas").then(stateOf, String)).toBe(expected);
});

test("a save without the name of an artifact does not go into the log of the canvas", async () => {
  const here = openWorld();
  const door = await here.rooms.door("canvas");
  const sent = door.send({ ...saveOf(1), log: "" });

  expect(await sent.catch(String)).toBe(
    "Error: a save names no artifact, and the log without a name is the canvas",
  );
  expect(here.batches).toEqual([]);
  expect(stateOf(door)).toBe(isWorking);
});

const removal = {
  personId: "ann",
  by: "owner",
  requestId: new Uint8Array(16).fill(9),
  endsRuns: true,
};

test("S9: a removal drains every artifact log before it reaches the canvas", async () => {
  const here = openWorld();
  const door = await here.rooms.door("canvas");
  const reply = Promise.withResolvers<void>();
  here.answer(async (batch, really) => {
    if (batch.log === "page") {
      await reply.promise;
    }

    return really(batch);
  });
  const saving = door.send(saveOf(1));
  const result = here.rooms.endAccess("canvas", removal);
  expect(door.isOpen()).toBe(false);
  expect(await door.send(saveOf(2))).toBe("stepped down");
  await settle();
  expect(here.batches.map(({ log }) => log)).toEqual(["page"]);
  reply.resolve();
  expect(await saving).toBe("stored");
  expect(await result).toEqual({ tag: "stored", history: "history", position: 1 });
  expect(here.batches.map(({ log }) => log)).toEqual(["page", ""]);
  expect(await door.send(saveOf(2))).toBe("stepped down");
});

test("S9: an unanswered save costs one claim lifetime and no removal succeeds", async () => {
  const here = openWorld();
  const door = await here.rooms.door("canvas");
  const reply = Promise.withResolvers<void>();
  here.answer(async () => {
    await reply.promise;

    return { tag: "unknown" };
  });
  const saving = door.send(saveOf(1));
  const result = here.rooms.endAccess("canvas", removal);
  await passesMs(here, claims.lastsMs);
  expect(await result).toEqual({ tag: "not_yet" });
  expect(door.ended.aborted).toBe(true);
  expect(here.batches).toHaveLength(1);
  reply.resolve();
  expect(await saving).toBe("stepped down");
});
