import { setTimeout as sleep } from "node:timers/promises";

import type { Core } from "@sanguine.build/core";
import { instance, object, parse } from "valibot";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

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
import { loadedCoreBytes } from "../src/budget.ts";
import type { Clock } from "../src/clock.ts";
import {
  pageOf,
  hears,
  joined,
  newTab,
  openWorld,
  passesMs,
  passUntil,
  reacts,
  type Tab,
  type World,
} from "./harness.ts";

const store = (here: World, entries: Array<Uint8Array>): Promise<void> =>
  here.another(async (owner) => {
    for (let head = 0; head < entries.length; head += 256) {
      const some = entries.slice(head, head + 256);

      expect(
        await here.journal.commit({
          ...{ ...owner, log: "", expectedHead: head },
          ...{ batchId: `after ${head}`, entries: some },
        }),
      ).toEqual({ tag: "stored", head: head + some.length });
    }
  });

const realClock: Clock = {
  now: Date.now,
  sleep: (ms, signal) => sleep(ms, undefined, { signal }).catch(() => {}),
};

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

function arrives(here: World, position: number, clientId = "A"): Tab {
  const tab = newTab(here);

  here.clients.set(clientId, "ann");
  tab.say({
    case: "hello",
    value: {
      protocol: 6,
      clientId,
      historyId: "history",
      position,
      pass: "",
      page: pageOf(clientId),
    },
  });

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
  const pages: Array<[number, number, number]> = [];

  here.reads(async (from, after, read) => {
    const page = await read(from, after);

    if (page.tag === "entries") {
      pages.push([after, after + page.entries.length, page.head]);
    }

    return page;
  });

  const ann = arrives(here, 10_000);

  await passUntil(here, ann, "welcome ann as A at 10001");
  expect(pages.length).toBeGreaterThan(1);
  let last = 0;

  for (const [after, end, head] of pages) {
    expect(after).toBe(last);
    expect(end).toBeGreaterThan(after);
    expect(head).toBe(10_001);
    last = end;
  }

  expect(last).toBe(10_001);
  ann.edit(edit("A1/x", "ann", [set("card", "x", 0)]));
  await hears(ann, "A1 saved");
  expect(ann.heard).toEqual([
    "welcome ann as A at 10001",
    "entry 10001 is S10001",
    "entry 10002 is A1",
    "A1 saved",
  ]);
  expect(
    cores.map((core) => view(core, "confirmed").whole.head),
    "the core has the whole log and the edit",
  ).toEqual([10_002]);
});

test("a room with a core of another version does not open, also when the canvas is empty", async () => {
  const here = openWorld({
    openCore: async () => ({ ...(await newCore()), version: "0.0.1" }),
  });

  const ann = arrives(here, 0);

  await reacts(ann);
  expect(ann.heard).toEqual([]);
  expect(ann.connection()).toBe("closed");
  expect(here.problems.map(({ error }) => String(error.cause ?? error))).toEqual([
    expect.stringContaining("Install the same version of all @sanguine.build packages."),
  ]);
  expect(
    here.database.prepare("SELECT id FROM canvas").all(),
    "it takes the canvas from no other server",
  ).toEqual([]);
});

test("a room reads on until the head when the journal gives its log in parts", async () => {
  const here = openWorld();
  const asked: Array<number> = [];

  await store(here, moves(5));
  here.reads(async (from, after, really) => {
    const reading = await really(from, after);

    asked.push(after);

    return reading.tag === "entries"
      ? { ...reading, entries: reading.entries.slice(0, 2) }
      : reading;
  });

  const ann = arrives(here, 4);

  await passUntil(here, ann, "entry 5 is S5");
  expect(ann.heard).toEqual(["welcome ann as A at 5", "entry 5 is S5"]);
  expect(asked).toEqual([0, 2, 4]);
});

test("an edit on another canvas is saved while a long log opens", async () => {
  const here = openWorld({ clock: realClock });

  const bot = await joined(here, "B", { author: "bot", canvas: "other" });
  let heardBeforeTheLastPart: Array<string> = [];

  await store(here, moves(20));
  here.reads(async (from, after, really) => {
    const reading = await really(from, after);

    heardBeforeTheLastPart = [...bot.heard];

    if (after === 0) {
      setImmediate(() => {
        bot.edit(edit("B1/x", "bot", [create("card")]));
      });
    }

    return reading.tag === "entries"
      ? { ...reading, entries: reading.entries.slice(0, 2) }
      : reading;
  });

  await hears(arrives(here, 19), "entry 20 is S20");
  expect(heardBeforeTheLastPart.at(-1)).toBe("B1 saved");
});

type Try = { readonly ms: number; readonly says: string };

async function opensSlowly(tries: ReadonlyArray<Try>) {
  const here = openWorld();
  const last = Promise.withResolvers<void>();
  let asked = 0;

  await store(here, moves(1));
  here.reads(async (from, after, really) => {
    const now = tries[asked];

    asked += 1;

    if (now === undefined) {
      await last.promise;

      return really(from, after);
    }

    await here.clock.sleep(now.ms, new AbortController().signal);

    if (now.says === "stale") {
      return { tag: "entries", head: 0, entries: [] };
    }

    throw new Error(now.says);
  });

  const ann = arrives(here, 0);

  await vi.waitUntil(() => asked === 1);

  return {
    ...{ here, ann, last },
    asked: () => asked,
    passes: async (ms: number) => {
      for (let left = ms; left > 0; left -= 100) {
        await passesMs(here, Math.min(left, 100));
      }
    },
    reported: () =>
      here.problems.map(({ error }) => {
        const said: Array<string> = [];

        for (let next: unknown = error; Error.isError(next); next = next.cause) {
          said.push(next.message);
        }

        return said;
      }),
  };
}

const closedRoom = 'the room "canvas" does not open';
const noAnswer = "the journal gave no answer in 30 seconds";

test.each<{ name: string; tries: ReadonlyArray<Try>; why: ReadonlyArray<string> }>([
  {
    name: "two failures take most of the time",
    tries: [
      { ms: 10_000, says: "first failure" },
      { ms: 10_000, says: "second failure" },
    ],
    why: ["second failure"],
  },
  { name: "one failure comes late", tries: [{ ms: 15_100, says: "late" }], why: ["late"] },
  { name: "one failure comes early", tries: [{ ms: 14_900, says: "early" }], why: [] },
  { name: "a failure comes at once", tries: [{ ms: 100, says: "at once" }], why: [] },
  { name: "nothing fails", tries: [], why: [] },
  {
    name: "an answer from an older copy comes after a late failure",
    tries: [
      { ms: 16_000, says: "late" },
      { ms: 4000, says: "stale" },
    ],
    why: ["the journal answered from behind the room"],
  },
])(
  "a room that does not open in time says why only if that took most of it: $name",
  async (now) => {
    const { here, ann, last, asked, passes, reported } = await opensSlowly(now.tries);

    await passes(29_900);
    expect(reported(), "not before 30 seconds").toEqual([]);
    expect(ann.connection()).toBe("open");
    await passes(100);
    expect(reported()).toEqual([[closedRoom, noAnswer, ...now.why]]);
    expect(ann.connection()).toBe("closed");

    last.reject(new Error("too late"));
    await passes(20_000);
    expect(reported(), "a late failure changes nothing").toHaveLength(1);
    expect(asked(), "nobody asks again").toBe(now.tries.length + 1);
    expect(here.clock.sleeping(), "no timer is left").toEqual([]);
  },
);

test("a room that opens after two failures reports nothing and leaves no timer", async () => {
  const { here, ann, last, passes, reported } = await opensSlowly([
    { ms: 1000, says: "first failure" },
    { ms: 1000, says: "second failure" },
  ]);

  await passes(3000);
  last.resolve();
  await hears(ann, "entry 1 is S1");
  expect(here.clock.sleeping()).toEqual([]);
  await passes(30_000);
  expect(reported()).toEqual([]);
  expect(ann.connection()).toBe("open");
});

test("a server that loses its claim while it opens a room steps down, and the next one opens", async () => {
  const here = openWorld();
  let isFirst = true;

  await store(here, moves(2));
  here.reads(async (from, after, really) => {
    if (isFirst) {
      isFirst = false;
      await here.another();
    }

    return really(from, after);
  });

  const ann = arrives(here, 0);

  await reacts(ann);
  expect(ann.heard).toEqual([]);
  expect(ann.connection()).toBe("closed");
  expect(here.problems, "a lost claim is no fault").toEqual([]);

  const again = arrives(here, 1);

  await hears(again, "entry 2 is S2");
  expect(again.heard).toEqual(["welcome ann as A at 2", "entry 2 is S2"]);
});

test("a server that loses its claim between two parts of a log steps down", async () => {
  const here = openWorld({ clock: realClock });
  const asked: Array<number> = [];

  await store(here, moves(5));
  here.reads(async (from, after, really) => {
    asked.push(after);

    if (after === 2) {
      await here.another();
    }

    const reading = await really(from, after);

    return reading.tag === "entries"
      ? { ...reading, entries: reading.entries.slice(0, 2) }
      : reading;
  });

  const ann = arrives(here, 0);

  await reacts(ann);
  expect(ann.heard).toEqual([]);
  expect(ann.connection()).toBe("closed");
  expect(asked).toEqual([0, 2]);
  expect(here.problems, "a lost claim is no fault").toEqual([]);
});

const idOf = (index: number): string => `card ${index}`.padEnd(36, "-");

const moving = (index: number) =>
  ["x", "y"].map((name) => fieldSet(idOf(index), name, index, 0, "ann"));

test("a core that loaded 10,000 objects and 10,000 entries stays in its budget", async () => {
  const [edits, size, count] = [25, 400, 10_000];
  const here = openWorld();

  const card = {
    ...{ x: 0, y: 0, width: 200, height: 100, color: "yellow" },
    text: "What the person wrote on this card",
  };

  const creating = (edit: number) =>
    Array.from({ length: size }, (_, at) => created(idOf(edit * size + at), card));

  await store(
    here,
    Array.from({ length: count }, (_, index) =>
      bytesOf(entry(`S${index + 1}/s`, "ann", index < edits ? creating(index) : moving(index))),
    ),
  );

  const opening = vi.spyOn(WebAssembly, "instantiate");

  onTestFinished(() => {
    opening.mockRestore();
  });

  const ann = arrives(here, count);

  await passUntil(here, ann, `welcome ann as A at ${count}`);
  expect(opening).toHaveBeenCalledTimes(1);

  const { exports } = parse(instance(WebAssembly.Instance), await opening.mock.results[0]?.value);
  const { memory } = parse(object({ memory: instance(WebAssembly.Memory) }), { ...exports });
  const { byteLength } = memory.buffer;

  expect(byteLength > loadedCoreBytes ? "too large" : "in its budget", `${byteLength} bytes`).toBe(
    "in its budget",
  );
});

test("a log without its beginning does not open as an empty canvas", async () => {
  const here = openWorld();

  await store(here, moves(2));
  here.database.exec("DELETE FROM entry WHERE position = 1");

  const ann = arrives(here, 0);

  await reacts(ann);
  expect(ann.heard).toEqual([]);
  expect(ann.connection(), "nobody waits for a canvas that does not open").toBe("closed");
  expect(here.problems, "the operator hears of it").not.toEqual([]);
});

test("a log that the core refuses does not open", async () => {
  const here = openWorld();

  await store(here, [move(1), move(3)]);

  const ann = arrives(here, 0);

  await reacts(ann);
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

  await reacts(ann);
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

  await reacts(ann);
  expect(ann.connection()).toBe("closed");
  expect(here.problems, "the operator hears of it").not.toEqual([]);
});

test("someone who left during the look-up does not close their next connection", async () => {
  const [asked, held, returned] = [
    Promise.withResolvers<void>(),
    Promise.withResolvers<void>(),
    Promise.withResolvers<void>(),
  ];

  let lookups = 0;

  const slowly = async (): Promise<boolean> => {
    asked.resolve();
    await held.promise;

    return true;
  };

  const here = openWorld({
    clients: {
      knows: (_, client) => {
        lookups += 1;

        if (lookups > 1) {
          return Promise.resolve(client !== "");
        }

        const answer = slowly();

        void answer.then(() => {
          returned.resolve();
        });

        return answer;
      },
      remember: async () => {},
    },
  });

  const old = arrives(here, 0);

  await asked.promise;
  old.leaves();

  const next = arrives(here, 0);

  await hears(next, "welcome ann as A at 0");
  held.resolve();
  await returned.promise;

  const later = arrives(here, 0, "B");

  await hears(later, "welcome ann as B at 0");
  expect(later.heard, "someone who came later is in").toEqual(["welcome ann as B at 0"]);
  expect(next.connection()).toBe("open");
  expect(old.heard).toEqual([]);
  next.edit(edit("A1/x", "ann", [create("card")]));
  await hears(next, "A1 saved");
  expect(next.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
});

test("of two connections that came while the room opened, only the hello of the newest is read", async () => {
  const lookups: Array<string> = [];

  const here = openWorld({
    clients: {
      knows: async (_, client) => {
        lookups.push(client);

        return true;
      },
      remember: async () => {},
    },
  });

  const old = arrives(here, 0);

  old.leaves();

  const next = arrives(here, 0);
  const later = arrives(here, 0, "B");

  await hears(later, "welcome ann as B at 0");
  expect(later.heard, "someone who came later is in").toEqual(["welcome ann as B at 0"]);
  expect(next.connection()).toBe("open");
  expect(lookups).toEqual(["A", "B"]);
  expect(old.heard).toEqual([]);
  next.edit(edit("A1/x", "ann", [create("card")]));
  await hears(next, "A1 saved");
  expect(next.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
});

test("closing the server ends the room of every canvas", async () => {
  const here = openWorld();
  const one = await joined(here, "A", { canvas: "one" });
  const two = await joined(here, "B", { canvas: "two" });

  await here.stops();
  expect([one.heard.at(-1), two.heard.at(-1)]).toEqual(["reconnect", "reconnect"]);
  expect([one.connection(), two.connection()]).toEqual(["closed", "closed"]);
});
