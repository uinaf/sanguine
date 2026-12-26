import type { Peer } from "@sanguine.build/room";
import { expect, test } from "vite-plus/test";

import { senderOf } from "../../../packages/core/test/words.ts";
import { fixed } from "../src/fixed.ts";
import { newStory } from "../src/generate.ts";
import { isRestoredClaim } from "../src/server.ts";
import type { Step } from "../src/story.ts";
import { type Asked, type List, watchWaits } from "../src/waits.ts";
import { runStory } from "../src/world.ts";
import { module } from "./run.ts";

const late = <Answer>(isHindered: boolean): Asked<Answer> => ({
  isHindered,
  answer: new Promise(() => {}),
});

const silent = (isHindered: boolean): List => ({
  knows: () => late(isHindered),
  remember: () => late(isHindered),
});

const nothing = () => {};

function watching(list: List) {
  const time = { now: 0, stillUntil: -Infinity };
  const heard: Array<string> = [];

  const waits = watchWaits({
    now: () => time.now,
    stillUntil: () => time.stillUntil,
    saw: (what) => heard.push(what),
    object: (_, { message }) => heard.push(message),
  });

  const clients = waits.clients(list);

  const page = (canvas = "canvas") => {
    let inner: Peer = { sender: senderOf("ann").sender, send: nothing, close: nothing };

    const { leave } = waits.enter(canvas, inner, (peer) => {
      inner = peer;

      return { receive: nothing, leave: nothing };
    });

    return {
      leave,
      knows: async () => clients.knows(canvas, "A", inner.sender),
      remember: async () => clients.remember(canvas, "B", inner.sender),
      sentAway: () => {
        inner.close();
      },
    };
  };

  const givesUp = (...pages: ReadonlyArray<ReturnType<typeof page>>): Array<string> => {
    waits.pageGivenUp({ canvas: "canvas", error: new Error("given up") });

    for (const each of pages) {
      each.sentAway();
    }

    waits.look();

    return heard.splice(0);
  };

  return { time, waits, page, givesUp, heard };
}

const fine = (call: string) => [`page sent away, no answer to ${call}`];
const wrong = ["given up"];

const lost = { history: "before", attempt: "first" };
const empty = { tag: "held", address: "", attempt: "", leftMs: 0 } as const;

test.each([
  ["no lost claim", undefined, "first", "after", empty],
  ["same history", lost, "first", "before", empty],
  ["another attempt", lost, "second", "after", empty],
  ["an address", lost, "first", "after", { ...empty, address: "server" }],
  ["an attempt in the answer", lost, "first", "after", { ...empty, attempt: "first" }],
  ["time left", lost, "first", "after", { ...empty, leftMs: 1 }],
] as const)("O11: %s is no evidence of a restore", (_, claim, attempt, history, answer) => {
  expect(isRestoredClaim(claim, attempt, history, answer)).toBe(false);
});

test("seed 4470: a restore ends a lost claim before the same attempt comes again (O11)", async () => {
  const counts = new Map<string, number>();
  const { troubles } = await runStory(newStory(4470, 1), { module, counts });

  expect(troubles).toEqual([]);
  expect(counts.get("journal: claim taken, answer lost")).toBe(1);
  expect(counts.get("canvas not opened, a restore ended the lost claim")).toBeGreaterThan(0);
});

test("a page may be given up when a fault has kept its own answer back for 5 seconds", () => {
  const { time, page, givesUp } = watching(silent(true));
  const ann = page();

  void ann.knows();
  time.now = 5000;
  expect(givesUp(ann)).toEqual(fine("knows"));
  expect(givesUp(), "a second alert").toEqual(wrong);
});

test("it is wrong too early, and when nothing but the room is slow", () => {
  for (const [isHindered, at] of [
    [true, 4999],
    [false, 5000],
  ] as const) {
    const { time, page, givesUp } = watching(silent(isHindered));
    const ann = page();

    void ann.knows();
    time.now = at;
    expect(givesUp(ann), `after ${at} ms`).toEqual(wrong);
  }
});

test("a page that has left explains no alert about another one", () => {
  const { time, page, givesUp } = watching(silent(true));
  const [ann, bo] = [page(), page()];

  void ann.knows();
  time.now = 1000;
  void bo.knows();
  time.now = 4000;
  ann.leave();
  time.now = 5000;
  expect(givesUp(bo), "Bo has waited for 4 seconds").toEqual(wrong);
});

test("of two pages, the one that waited for 5 seconds must be the one that is sent away", () => {
  const { time, page, givesUp } = watching(silent(true));
  const [ann, bo] = [page(), page()];

  void ann.knows();
  time.now = 1000;
  void bo.knows();
  time.now = 5000;
  expect(givesUp(bo)).toEqual(wrong);
  expect(givesUp(ann)).toEqual(fine("knows"));
});

test("two pages that ask at once need one alert each, and a page of another canvas counts for none", () => {
  const { time, waits, page, givesUp } = watching(silent(true));
  const [ann, bo, cem] = [page(), page(), page("another")];

  void ann.knows();
  void bo.knows();
  void cem.knows();
  time.now = 5000;
  waits.pageGivenUp({ canvas: "canvas", error: new Error("given up") });
  waits.pageGivenUp({ canvas: "canvas", error: new Error("given up") });
  cem.sentAway();
  expect(givesUp(ann, bo)).toEqual([...fine("knows"), ...fine("knows"), ...wrong]);
});

test("a page that still waits after its 5 seconds is a failure, and is told once", () => {
  const { time, waits, page, heard } = watching(silent(true));

  void page().remember();
  time.now = 5001;
  waits.look();
  waits.look();
  expect(heard).toEqual(["a page waits for remember for more than 5 seconds"]);
});

test("a server stands still while it asks: the answer comes first, and then the timer", async () => {
  const answer = Promise.withResolvers<boolean>();

  const { time, waits, page, givesUp, heard } = watching({
    ...silent(false),
    knows: () => ({ isHindered: false, answer: answer.promise }),
  });

  const ann = page();
  const known = ann.knows();

  time.stillUntil = 8000;
  time.now = 6000;
  waits.look();
  expect(heard, "while it stands still").toEqual([]);
  time.now = 8000;
  answer.resolve(false);
  await known;
  void ann.remember();
  waits.look();
  time.now = 8001;
  expect(givesUp(ann)).toEqual(fine("remember"));
});

test("a room may ask for a page that has just left, and nobody waits for that answer", () => {
  const { time, waits, page, heard } = watching(silent(true));
  const ann = page();

  ann.leave();
  void ann.remember();
  time.now = 6000;
  waits.look();
  expect(heard).toEqual([]);
});

test("a standstill that is over explains nothing", () => {
  const { time, page, givesUp } = watching(silent(false));
  const ann = page();

  void ann.knows();
  time.stillUntil = 2000;
  time.now = 5000;
  expect(givesUp(ann)).toEqual(wrong);
});

test("an opening may give up after 30 seconds for its own lost answer, and a later one may not", () => {
  const { time, waits } = watching(silent(true));

  waits.loses("canvas");
  time.now = 5000;
  expect(waits.explainsOpening("canvas"), "early").toBe(false);
  time.now = 30_000;
  expect(waits.explainsOpening("another")).toBe(false);
  expect(waits.explainsOpening("canvas")).toBe(true);
  time.now = 35_001;
  expect(waits.explainsOpening("canvas"), "long after").toBe(false);
  time.now = 31_000;
  waits.opens("canvas");
  expect(waits.explainsOpening("canvas"), "the next opening").toBe(false);
});

const lateAnswer = "journal: client id answers late";
const [toKnows, toRemember] = [...fine("knows"), ...fine("remember")];

test.each([
  [
    "a page whose client id is found too late comes again, and its edit is stored once",
    { [`${toKnows}`]: 1, [lateAnswer]: 1 },
  ],
  [
    "a page whose new client id is stored too late comes again, and its edit is stored once",
    { [`${toRemember}`]: 2, [lateAnswer]: 2 },
  ],
  [
    "two pages that come back in an outage are both sent away, and each edit is stored once",
    { [`${toKnows}`]: 2 },
  ],
  [
    "a page leaves while its client id is looked for, and another one goes on waiting",
    { [`${toKnows}`]: 1, [lateAnswer]: 2 },
  ],
  [
    "a canvas opens late because an answer is lost, and then a client id answers late",
    { "canvas not opened, the journal gave no answer": expect.any(Number), [`${toKnows}`]: 2 },
  ],
  [
    "a server is killed while it stands still, and in the next one a client id answers late",
    { [`${toKnows}`]: 2, [lateAnswer]: 2 },
  ],
  [
    "a server is killed while it stands still, and the next one stands still for less",
    { [`${toKnows}`]: 2, "a server stood still": 2 },
  ],
])("the story meets what its name says: %s", async (name, expected) => {
  const story = fixed.find((each) => each.name === name)?.story;

  if (story === undefined) {
    throw new Error(`there is no story "${name}"`);
  }

  const counts = new Map<string, number>();
  const { troubles } = await runStory(story, { module, counts });

  expect(troubles).toEqual([]);
  expect(Object.fromEntries(counts)).toMatchObject(expected);
});

test.each([1, 2])(
  "generated stories stay whole when client ids answer late, with %i server(s)",
  { timeout: 120_000 },
  async (servers) => {
    const counts = new Map<string, number>();

    for (let seed = 1; seed <= 40; seed += 1) {
      const story = newStory(seed, servers);

      const lates = Array.from({ length: 6 }, (_, index): Step => ({
        ...{
          do: "journal",
          at: Math.floor((story.lasts * index) / 6),
          server: 1 + (index % servers),
        },
        ...{ how: "client id answers late", times: 1 + (index % 2) },
      }));

      const steps = [...story.steps, ...lates].toSorted((one, other) => one.at - other.at);
      const { troubles } = await runStory({ ...story, steps }, { module, counts });

      expect(troubles, `seed ${seed}`).toEqual([]);
    }

    for (const what of [toKnows, toRemember, lateAnswer, "journal out of reach"]) {
      expect(counts.get(`${what}`), what).toBeGreaterThan(0);
    }
  },
);
