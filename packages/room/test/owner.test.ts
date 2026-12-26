import { expect, test } from "vite-plus/test";

import { create, edit } from "../../core/test/words.ts";
import { claims, patience } from "../src/budget.ts";
import {
  becomes,
  hears,
  joined,
  newTab,
  openWorld,
  passesMs,
  settle,
  type World,
} from "./harness.ts";

const card = edit("A1/x", "ann", [create("card", { x: 0 })]);
const chainOf = (error: unknown): string =>
  Error.isError(error) ? `${error.message}; ${chainOf(error.cause)}` : "";

const later = edit("A2/x", "ann", [create("other")]);

async function whoAsks({ journal }: World): Promise<string> {
  const asked = await journal.claim("canvas", "the next server", "next");

  return asked.tag === "held" ? `held by ${asked.address || "nobody"}` : "claimed at once";
}

test("a server keeps a quiet canvas, and no other server gets it", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  await passesMs(here, 60_000);
  expect(await whoAsks(here)).toBe("held by this server");
  ann.edit(card);
  await hears(ann, "A1 saved");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
});

test("a room whose canvas was taken steps down within a second, also when nobody edits", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  await here.another();
  await passesMs(here, claims.everyMs);
  await hears(ann, "reconnect");
  expect(here.batches).toEqual([]);
  expect(here.problems, "a lost claim is no fault").toEqual([]);
});

test("a server that stood still for 10 seconds goes on when nobody took its canvas", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.clock.pass(10_000);
  ann.edit(card);
  await hears(ann, "A1 saved");
  await passesMs(here, 5000);
  expect(ann.connection()).toBe("open");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
});

test("a page that says hello while another server has the canvas waits, and opens when that one is gone", async () => {
  const here = openWorld();

  await here.journal.claim("canvas", "a server that is gone", "its last");

  const ann = newTab(here);

  ann.say({
    case: "hello",
    value: {
      protocol: 6,
      clientId: "",
      historyId: "",
      position: 0,
      pass: "",
      page: new Uint8Array(16),
    },
  });
  await passesMs(here, claims.lastsMs - 1000);
  expect([ann.connection(), ann.heard.length], "while the claim lives").toEqual(["open", 0]);
  await passesMs(here, 1000 + claims.askMs);
  await becomes(() => ann.heard.length, 1);
  expect(ann.connection()).toBe("open");
  expect(here.problems).toEqual([]);
});

test("a planned stop saves what is on its way, says so, and the next server need not wait", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const { promise: answered, resolve: answer } = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await answered;

    return really(batch);
  });
  ann.edit(card);
  await becomes(() => here.batches.length, 1);

  const stopped = here.rooms.stop();

  ann.edit(later);
  await settle();
  expect(ann.connection(), "while the save is on its way").toBe("open");
  expect(await whoAsks(here)).toBe("held by this server");
  answer(undefined);
  await stopped;
  expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved", "reconnect"]);
  expect(here.batches, "nothing after the stop").toHaveLength(1);
  expect(await whoAsks(here)).toBe("claimed at once");
});

test("a planned stop gives back a canvas whose last save another batch had overtaken", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const { promise: answered, resolve: answer } = Promise.withResolvers<undefined>();

  here.answer(async () => {
    await answered;

    return { tag: "conflict", head: 1 };
  });
  ann.edit(card);
  await becomes(() => here.batches.length, 1);

  const stopped = here.rooms.stop();

  answer(undefined);
  await stopped;
  expect(await whoAsks(here)).toBe("claimed at once");
});

test("a planned stop without an answer to its last save gives nothing back", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.answer(() => new Promise(() => {}));
  ann.edit(card);
  await becomes(() => here.batches.length, 1);

  const before = here.clock.now();

  await here.stops();
  expect(here.clock.now() - before).toBe(patience.answerMs);
  expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);
  expect(await whoAsks(here)).toBe("held by this server");
});

test.each([
  ["at once", 0],
  ["after the room has heard it", claims.everyMs],
])(
  "a planned stop ends when another process has moved the tables on, %s",
  async (_, waitedMs) => {
    const here = openWorld();
    const ann = await joined(here, "A");

    ann.edit(card);
    await hears(ann, "A1 saved");
    here.database.exec("UPDATE journal SET version = version + 1, oldest = version + 1");
    await passesMs(here, waitedMs);
    expect(ann.connection()).toBe(waitedMs === 0 ? "open" : "closed");

    const before = here.clock.now();

    await here.stops();
    expect(here.clock.now() - before, "how long the stop took").toBeLessThanOrEqual(1000);
    expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved", "reconnect"]);
    expect(here.rooms.state("canvas")).toBe("closed");
    expect(here.problems, "a canvas that is given back too late is no fault").toEqual([]);
  },
);

test("a canvas whose tables have moved on does not open again, and the operator hears why", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  here.database.exec("UPDATE journal SET version = version + 1, oldest = version + 1");
  await passesMs(here, claims.everyMs);
  await hears(ann, "reconnect");

  const again = newTab(here);

  await passesMs(here, claims.openMs + 1000);
  await becomes(again.connection, "closed");
  expect(here.problems.map(({ error }) => chainOf(error))).toEqual([
    expect.stringContaining("Start the newer release again"),
  ]);
});
