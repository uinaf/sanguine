import type { Core } from "@sanguine.build/core";
import { expect, test } from "vite-plus/test";

import {
  bytesOf,
  create,
  created,
  edit,
  entry,
  fieldSet,
  newCore,
  set,
  view,
} from "../../core/test/words.ts";
import { hears, joined, newTab, openWorld, settle, type Tab, type World } from "./harness.ts";

async function store(here: World, entries: Array<Uint8Array>): Promise<void> {
  const { history, fence } = await here.journal.claim("canvas");

  for (let head = 0; head < entries.length; head += 256) {
    const some = entries.slice(head, head + 256);

    expect(
      await here.journal.commit({
        ...{ canvas: "canvas", history, fence, expectedHead: head },
        ...{ batchId: `after ${head}`, entries: some },
      }),
    ).toEqual({ tag: "stored", head: head + some.length });
  }
}

const move = (number: number): Uint8Array =>
  bytesOf(
    entry(`S${number}/s`, "ann", [
      number === 1
        ? created("card", { x: number })
        : fieldSet("card", "x", number, number - 1, "ann"),
    ]),
  );

const moves = (count: number): Array<Uint8Array> =>
  Array.from({ length: count }, (_, index) => move(index + 1));

function arrives(here: World, position: number): Tab {
  const tab = newTab(here);

  here.clients.add("A");
  tab.say({ case: "hello", value: { protocol: 1, clientId: "A", historyId: "history", position } });

  return tab;
}

test("a log that needs two messages opens whole and takes the next edit", async () => {
  const cores: Array<Core> = [];

  const here = openWorld({
    openCore: async () => {
      const core = await newCore();

      cores.push(core);

      return core;
    },
  });

  await store(here, moves(10_001));

  const ann = arrives(here, 10_000);

  await hears(ann, "welcome ann as A at 10001");
  expect(
    cores.map((core) => view(core, "confirmed").whole.head),
    "the core has the whole log",
  ).toEqual([10_001]);
  ann.edit(edit("A1/x", "ann", [set("card", "x", 0)]));
  await hears(ann, "A1 saved");
  expect(ann.heard).toEqual([
    "welcome ann as A at 10001",
    "entry 10001 is S10001",
    "entry 10002 is A1",
    "A1 saved",
  ]);
});

test("a log without its beginning does not open as an empty canvas", async () => {
  const here = openWorld();

  await store(here, moves(2));
  here.database.exec("DELETE FROM entry WHERE position = 1");

  const ann = arrives(here, 0);

  await hears(ann, "welcome ann as A at 0");
  expect(ann.heard).toEqual([]);
  expect(ann.connection(), "nobody waits for a canvas that does not open").toBe("closed");
  expect(here.problems, "the operator hears of it").not.toEqual([]);
});

test("a log that the core refuses does not open", async () => {
  const here = openWorld();

  await store(here, [move(1), move(3)]);

  const ann = arrives(here, 0);

  await hears(ann, "welcome ann as A at 2");
  expect(ann.heard).toEqual([]);
  expect(ann.connection()).toBe("closed");
});

test("a client that comes back gets every entry that it missed", async () => {
  const here = openWorld();

  await store(here, moves(4));

  const ann = arrives(here, 1);

  await hears(ann, "entry 4 is S4");
  expect(ann.heard).toEqual([
    "welcome ann as A at 4",
    "entry 2 is S2",
    "entry 3 is S3",
    "entry 4 is S4",
  ]);
});

test("a client that is 1 ahead of the log does not come in", async () => {
  const here = openWorld();

  await store(here, moves(2));

  const ann = arrives(here, 3);

  await hears(ann, "welcome ann as A at 2");
  expect(ann.heard).toEqual([]);
  expect(ann.connection()).toBe("closed");
});

test("nobody waits when the server cannot look up the client ids", async () => {
  const here = openWorld({
    clients: {
      knows: () => Promise.reject(new Error("the file is locked")),
      remember: async () => {},
    },
  });

  const ann = arrives(here, 0);

  await hears(ann, "nothing");
  expect(ann.connection()).toBe("closed");
  expect(here.problems, "the operator hears of it").not.toEqual([]);
});

/** The first look-up of a client id waits until the test lets it go. */
function withSlowLookup(): { here: World; asked: Promise<void>; goOn: () => void } {
  const [asked, answered] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let lookups = 0;

  const here = openWorld({
    clients: {
      knows: async () => {
        lookups += 1;

        if (lookups === 1) {
          asked.resolve();
          await answered.promise;
        }

        return true;
      },
      remember: async () => {},
    },
  });

  return { here, asked: asked.promise, goOn: answered.resolve };
}

async function staysOpen(tab: Tab): Promise<void> {
  await settle();
  tab.edit(edit("A1/x", "ann", [create("card")]));
  await hears(tab, "A1 saved");
  expect(tab.connection()).toBe("open");
  expect(tab.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
}

test("someone who left during the look-up does not close their next connection", async () => {
  const { here, asked, goOn } = withSlowLookup();
  const old = arrives(here, 0);

  await asked;
  old.leaves();

  const next = arrives(here, 0);

  await hears(next, "welcome ann as A at 0");
  goOn();
  await staysOpen(next);
});

test("someone who left while the room opened does not close their next connection", async () => {
  const { here, asked, goOn } = withSlowLookup();
  const old = arrives(here, 0);

  old.leaves();

  const next = arrives(here, 0);

  await asked;
  await settle();
  goOn();
  await hears(next, "welcome ann as A at 0");
  await staysOpen(next);
});

test("closing the server ends the room of every canvas", async () => {
  const here = openWorld();
  const one = await joined(here, "A", { canvas: "one" });
  const two = await joined(here, "B", { canvas: "two" });

  here.rooms.close();
  expect([one.heard.at(-1), two.heard.at(-1)]).toEqual(["reconnect", "reconnect"]);
  expect([one.connection(), two.connection()]).toEqual(["closed", "closed"]);
});
