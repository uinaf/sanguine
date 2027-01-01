import { damages } from "./snapshots.ts";
import { type Step, snapshotMoments, type Story } from "./story.ts";

type Name = "Ann" | "Bo" | "Cem";

const tabs: Record<Name, number> = { Ann: 1, Bo: 2, Cem: 3 };

type Act = Extract<Step, { do: "edit" }>["act"];

const edit = (at: number, who: Name, id: number, act: Act, card: number): Step => ({
  ...{ do: "edit", at, tab: tabs[who] },
  ...{ id, act, card },
});

const calm = (servers: number, last: number, steps: ReadonlyArray<Step>): Story => ({
  ...{ seed: 1, calm: true, tabs: 2, servers, last, lasts: 12_000 },
  steps: [...steps],
});

const noCore = (at: number): Step => ({
  ...{ do: "moment", at, tab: 1, when: "at a new core", how: "no core", skip: 0, lasts: 0 },
});

export type Fixed = { readonly name: string; readonly rule: string; readonly story: Story };

const fill = (from: number, cards: number, firstId: number): ReadonlyArray<Step> =>
  Array.from({ length: cards }, (_, index) =>
    edit(from + index * 200, index % 2 === 0 ? "Ann" : "Bo", firstId + index, "create", 1 + index),
  );

const killed = (at: number, when: Extract<Step, { do: "kill" }>["when"] = "now"): Step => ({
  ...{ do: "kill", at, server: 1, when, down: 500, vanishes: false, gently: false },
});

const withAgent = (...steps: ReadonlyArray<Step>): Story => ({
  ...calm(1, 1, [
    edit(1000, "Ann", 1, "create", 1),
    edit(1100, "Ann", 2, "create", 2),
    { do: "run", at: 1500, tab: 2, how: "start", of: 2, id: 3 },
    edit(2000, "Bo", 4, "move", 1),
    ...steps,
  ]),
  ...{ seed: 2, agents: [0, 1], lasts: 20_000 },
});

const inHand = (at: number, card: number, lasts: number, id: number): Step => ({
  ...{ do: "hold", at, tab: 1, cards: [card], lasts, id },
});

const between = (from: number, count: number, gap: number, id: (index: number) => number) =>
  Array.from({ length: count }, (_, index) => edit(from + index * gap, "Bo", id(index), "move", 2));

export const heldStories = {
  toldLate: withAgent(
    { do: "stall", at: 2500, tab: 1, way: "down", lasts: 6000 },
    ...between(2600, 2, 60, (index) => 12 * (index + 1)),
    ...between(2720, 30, 20, (index) => 1001 + 3 * index),
    inHand(3500, 1, 6000, 5),
    ...between(3540, 4, 60, (index) => 2002 + 3 * index),
  ),
  releasedEarly: withAgent(
    inHand(3000, 1, 3000, 5),
    { do: "journal", at: 4900, server: 1, how: "question unanswered", times: 2 },
    edit(5000, "Ann", 6, "nothing", 2),
    edit(8000, "Bo", 7, "move", 1),
    edit(10_500, "Bo", 8, "move", 1),
  ),

  stalled: withAgent(
    inHand(3000, 1, 12_000, 5),
    { do: "stall", at: 4500, tab: 1, way: "up", lasts: 8000 },
    edit(6000, "Bo", 6, "move", 1),
    edit(9500, "Bo", 7, "move", 1),
  ),
  takenOver: {
    ...withAgent(
      inHand(3000, 1, 12_000, 5),
      { do: "route", at: 4000, tab: 2, server: 2 },
      { do: "stall", at: 4500, tab: 1, way: "both", lasts: 6000 },
      {
        ...{ do: "kill", at: 4600, server: 1, when: "now" },
        ...{ down: 100, vanishes: false, gently: true },
      },
      edit(5000, "Bo", 6, "move", 1),
    ),
    servers: 2,
  },
  countedSlowly: withAgent(
    { do: "slow clock", at: 2500, tab: 1, percent: 5 },
    inHand(3000, 1, 12_000, 5),
    { do: "stall", at: 4500, tab: 1, way: "up", lasts: 8000 },
    edit(8100, "Bo", 6, "move", 1),
  ),
  undone: withAgent(inHand(3000, 1, 3000, 5), {
    do: "run",
    at: 4000,
    tab: 1,
    how: "undo",
    of: 2,
    id: 6,
  }),
  grabbedMeanwhile: withAgent(
    { do: "journal", at: 2900, server: 1, how: "lands late", times: 1 },
    { do: "run", at: 3000, tab: 1, how: "undo", of: 2, id: 5 },
    inHand(3020, 1, 3000, 6),
  ),
  alwaysAnAgent: withAgent(
    ...Array.from({ length: 60 }, (_, index) =>
      edit(3000 + index * 7, "Bo", 10 + index, "move", 2),
    ),
    inHand(3100, 1, 3000, 5),
  ),
} as const;

/** Played before the generated stories: bugs that the simulator once found, and rare moments. */
export const fixed: ReadonlyArray<Fixed> = [
  ...(["newest", "all"] as const).flatMap((which) =>
    damages.map((how) => ({
      name: `a server that starts again, and of ${which === "all" ? "every checked snapshot" : "the newest checked snapshot"} a part is ${how}`,
      rule: "P8",
      story: calm(1, 1, [
        ...fill(1000, 5, 1),
        ...[6, 7, 8, 9].map((id) => edit(2000 + id * 200, "Ann", id, "move", id - 5)),
        { do: "damage", at: 5000, which, how },
        killed(5100),
        ...[10, 11, 12, 13].map((id) => edit(5000 + id * 200, "Bo", id, "move", id - 9)),
      ]),
    })),
  ),
  ...snapshotMoments.map((when) => ({
    name: `a server that is killed ${when}`,
    rule: "P2",
    story: calm(1, 1, [...fill(1000, 5, 1), killed(900, when), edit(6000, "Bo", 6, "move", 2)]),
  })),
  {
    name: "a server that starts again, and an entry of the log stops every core",
    rule: "R4",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      edit(1500, "Bo", 2, "create", 2),
      { do: "unreadable", at: 2500 },
      { do: "cut", at: 2550, tab: 2, how: "clean" },
      edit(2600, "Ann", 3, "move", 1),
      killed(3500),
      edit(5000, "Ann", 4, "move", 1),
      edit(5000, "Bo", 5, "move", 2),
      { do: "cut", at: 9000, tab: 1, how: "clean" },
    ]),
  },
  {
    name: "a core that stops at a part of a snapshot, while edits are on their way",
    rule: "R1, P2",
    story: calm(1, 1, [
      { do: "trap", at: 900, server: 1, how: "snapshot" },
      ...fill(1000, 5, 1),
      ...[6, 7, 8, 9].map((id) => edit(1000 + id * 20, "Ann", id, "move", 1)),
    ]),
  },
  {
    name: "a page that crashes right after a refusal never sends that edit again",
    rule: "E4, E5",
    story: calm(1, 1, [
      { do: "device", at: 900, tab: 1, ms: 1000, lasts: 3000 },
      edit(1000, "Ann", 1, "move", 1),
      { do: "close", at: 3500, tab: 1, lasts: 3000, crashes: true, forGood: false },
      { do: "kill", at: 3600, server: 1, when: "now", down: 100, vanishes: false, gently: false },
      edit(6000, "Bo", 2, "create", 1),
    ]),
  },
  {
    name: "a page whose device is full keeps its picture",
    rule: "E9",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "full", at: 1999, tab: 1, times: 1, stays: false },
      edit(2000, "Bo", 2, "create", 2),
    ]),
  },
  {
    name: "a page whose device stays full is live again",
    rule: "E9",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "full", at: 1030, tab: 1, times: 1, stays: true },
      edit(5000, "Bo", 2, "create", 2),
    ]),
  },
  {
    name: "a page that only looks notices that its connection is dead",
    rule: "W6",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "cut", at: 3000, tab: 1, how: "half-open" },
      edit(5000, "Bo", 2, "create", 2),
    ]),
  },
  {
    name: "a page that loads again leaves a server that goes silent",
    rule: "E8",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "silence", at: 2000, tab: 1 },
      { do: "page core", at: 2010, tab: 1 },
      edit(2020, "Ann", 2, "move", 1),
    ]),
  },
  {
    name: "a page says at once that it did not take an edit before its canvas has loaded",
    rule: "E5",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "move", 1),
      { do: "kill", at: 2000, server: 1, when: "now", down: 6000, vanishes: false, gently: false },
      { do: "close", at: 3000, tab: 1, lasts: 100, crashes: false, forGood: true },
      { do: "full", at: 3101, tab: 1, times: 2, stays: false },
      edit(4130, "Ann", 2, "move", 1),
    ]),
  },
  {
    name: "a page whose device is full goes on when it hears saved without the entry",
    rule: "E5",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "message", at: 1023, tab: 1, way: "down", how: "drop" },
      { do: "full", at: 1028, tab: 1, times: 1, stays: true },
    ]),
  },
  {
    name: "the saved edit of a closed tab leaves the device once it has room",
    rule: "E5",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "close", at: 1012, tab: 1, lasts: 100, crashes: true, forGood: true },
      { do: "full", at: 1200, tab: 1, times: 2, stays: false },
    ]),
  },
  ...(["cut", "core stops"] as const).map((how) => ({
    name:
      how === "cut"
        ? "a page that starts again takes an edit, loses its connection and is live again"
        : "a page that starts again takes an edit, loses its core and is live again",
    rule: "E9",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "message", at: 1999, tab: 1, way: "down", how: "double" },
      edit(2000, "Bo", 2, "create", 2),
      edit(2100, "Bo", 3, "create", 3),
      {
        ...{ do: "moment", at: 2100, tab: 1, when: "after a write while it starts over" },
        ...{ how, that: "adds an edit", skip: 0, lasts: 0 },
      },
      { do: "slow", at: 2150, tab: 1, ms: 1000, lasts: 5000 },
      ...[2400, 2900, 3400, 3900, 4400].map((at, index) => edit(at, "Ann", 4 + index, "move", 1)),
    ]),
  })),
  {
    name: "a page that misses an entry keeps its picture",
    rule: "E9",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "message", at: 1999, tab: 1, way: "down", how: "drop" },
      edit(2000, "Bo", 2, "create", 2),
      edit(2100, "Bo", 3, "create", 3),
    ]),
  },
  {
    name: "a page that starts again keeps its own saved cards on the screen",
    rule: "E9",
    story: calm(1, 1, [
      edit(980, "Bo", 1, "create", 1),
      edit(1000, "Ann", 2, "create", 2),
      { do: "full", at: 1012, tab: 1, times: 1, stays: false },
      { do: "device", at: 1100, tab: 1, ms: 1000, lasts: 10_000 },
      { do: "cut", at: 4600, tab: 1, how: "clean" },
    ]),
  },
  {
    name: "a page that starts again twice keeps its own saved work on the screen",
    rule: "E9",
    story: calm(1, 1, [
      edit(2000, "Ann", 1, "create", 1),
      edit(2000, "Ann", 2, "move", 1),
      { do: "full", at: 2021, tab: 1, times: 1, stays: false },
      {
        ...{ do: "moment", at: 2021, tab: 1, how: "device full", skip: 2, lasts: 0 },
        when: "during a write while it starts over",
      },
    ]),
  },
  {
    name: "a page never sends an edit that it did not take",
    rule: "E5",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "page core", at: 1001, tab: 1 },
      edit(3000, "Bo", 2, "create", 2),
    ]),
  },
  {
    name: "an edit that is stored is never refused, also when the core stops on it",
    rule: "R3",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "cut", at: 1022, tab: 1, how: "clean" },
      { do: "trap", at: 1030, server: 1, how: "any" },
      { do: "device", at: 1100, tab: 1, ms: 1000, lasts: 10_000 },
      {
        ...{ do: "moment", at: 1100, tab: 1, when: "during a write", how: "crash" },
        ...{ skip: 2, lasts: 1000 },
      },
    ]),
  },
  {
    name: "a page that asks again after a refusal hears the same reason",
    rule: "E4",
    story: calm(1, 1, [
      { do: "journal", at: 0, server: 1, how: "too large", times: 5 },
      edit(1000, "Ann", 1, "create", 1),
      {
        ...{ do: "moment", at: 2000, tab: 1, when: "during a write", how: "crash" },
        ...{ skip: 0, lasts: 619 },
      },
      edit(2000, "Bo", 2, "create", 1),
      { do: "journal", at: 2000, server: 1, how: "unavailable", times: 5 },
      edit(2000, "Bo", 3, "move", 1),
    ]),
  },
  {
    name: "a page that crashes before it draws again keeps its saved cards",
    rule: "E9",
    story: calm(1, 1, [
      {
        ...{ do: "moment", at: 0, tab: 1, how: "crash", that: "removes an edit" },
        ...{ when: "after a write while it starts over", skip: 0, lasts: 200 },
      },
      edit(980, "Bo", 1, "create", 1),
      edit(1000, "Ann", 2, "create", 2),
      { do: "full", at: 1012, tab: 1, times: 1, stays: false },
      { do: "device", at: 1100, tab: 1, ms: 1000, lasts: 10_000 },
      { do: "cut", at: 4600, tab: 1, how: "clean" },
    ]),
  },
  {
    name: "a refused edit leaves the screen when the core of the page stopped",
    rule: "E4",
    story: calm(1, 1, [
      { do: "journal", at: 3000, server: 1, how: "too large", times: 6 },
      edit(4000, "Ann", 1, "create", 1),
      { do: "page core", at: 5000, tab: 1 },
    ]),
  },
  {
    name: "a dead server stores nothing after the next claim",
    rule: "O1, rules 1",
    story: calm(1, 1, [
      { do: "journal", at: 900, server: 1, how: "lands late", times: 1 },
      edit(1000, "Ann", 1, "create", 1),
      { do: "close", at: 1090, tab: 1, lasts: 30_000, crashes: true, forGood: false },
      { do: "kill", at: 1100, server: 1, when: "now", down: 100, vanishes: false, gently: false },
    ]),
  },
  {
    name: "a room knows the entry that lands just before its claim",
    rule: "O1",
    story: calm(1, 1, [
      { do: "journal", at: 900, server: 1, how: "lands late", times: 1 },
      edit(1040, "Ann", 1, "create", 1),
      { do: "kill", at: 1100, server: 1, when: "now", down: 4500, vanishes: false, gently: false },
      edit(5950, "Bo", 2, "move", 1),
    ]),
  },
  {
    name: "a room gives up on an answer of the journal that never comes",
    rule: "O4",
    story: calm(1, 1, [
      { do: "journal", at: 10_000, server: 1, how: "not stored, answer unknown", times: 3 },
      { do: "journal", at: 10_001, server: 1, how: "not stored, answer lost", times: 1 },
      edit(11_000, "Ann", 1, "create", 1),
    ]),
  },
  {
    name: "saved is never said about another edit with the same number",
    rule: "E1, E3",
    story: calm(1, 1, [
      { do: "old copy", at: 900, tab: 1, lasts: 130 },
      { do: "journal", at: 950, server: 1, how: "stored, answer late", times: 1 },
      edit(1000, "Ann", 1, "create", 1),
      edit(1100, "Ann", 2, "create", 2),
      { do: "decide", at: 11_000, tab: 1, how: "drop", item: 0, id: 0 },
    ]),
  },
  {
    name: "a new tab goes on with the unsent edits of a closed one",
    rule: "E1, E5",
    story: calm(1, 1, [
      { do: "kill", at: 900, server: 1, when: "now", down: 3000, vanishes: false, gently: false },
      edit(1000, "Ann", 1, "create", 1),
      { do: "close", at: 1500, tab: 1, lasts: 1000, crashes: true, forGood: true },
    ]),
  },
  {
    name: "a page leaves a server that says welcome and nothing more",
    rule: "E8",
    story: calm(1, 1, [
      edit(1000, "Bo", 1, "create", 1),
      { do: "silence", at: 2000, tab: 1 },
      edit(2010, "Bo", 2, "create", 2),
    ]),
  },
  {
    name: "a page whose client id is found too late comes again, and its edit is stored once",
    rule: "E1, E5",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "journal", at: 2000, server: 1, how: "client id answers late", times: 1 },
      { do: "cut", at: 2050, tab: 1, how: "clean" },
      edit(2060, "Ann", 2, "create", 2),
    ]),
  },
  {
    name: "a page whose new client id is stored too late comes again, and its edit is stored once",
    rule: "E1, E5",
    story: calm(1, 1, [
      { do: "journal", at: 0, server: 1, how: "client id answers late", times: 2 },
      edit(500, "Ann", 1, "create", 1),
    ]),
  },
  {
    name: "two pages that come back in an outage are both sent away, and each edit is stored once",
    rule: "E1, E5",
    story: calm(1, 1, [
      ...fill(1000, 2, 1),
      { do: "outage", at: 2000, server: 1, lasts: 5000 },
      { do: "cut", at: 2050, tab: 1, how: "clean" },
      { do: "cut", at: 2050, tab: 2, how: "clean" },
      edit(2060, "Ann", 3, "create", 3),
      edit(2060, "Bo", 4, "create", 4),
    ]),
  },
  {
    name: "a page leaves while its client id is looked for, and another one goes on waiting",
    rule: "E1, E5",
    story: calm(1, 1, [
      ...fill(1000, 2, 1),
      { do: "journal", at: 2000, server: 1, how: "client id answers late", times: 2 },
      { do: "cut", at: 2050, tab: 1, how: "clean" },
      { do: "cut", at: 3000, tab: 2, how: "clean" },
      { do: "cut", at: 5000, tab: 1, how: "clean" },
      edit(5010, "Ann", 3, "create", 3),
      edit(5010, "Bo", 4, "create", 4),
    ]),
  },
  {
    name: "a canvas opens late because an answer is lost, and then a client id answers late",
    rule: "E1, P8",
    story: {
      ...calm(1, 1, [
        ...fill(1000, 5, 1),
        killed(5000),
        { do: "journal", at: 5100, server: 1, how: "snapshot answer lost", times: 1 },
        { do: "journal", at: 5100, server: 1, how: "client id answers late", times: 2 },
        edit(6000, "Bo", 6, "move", 2),
      ]),
      lasts: 60_000,
    },
  },
  {
    name: "a server is killed while it stands still, and in the next one a client id answers late",
    rule: "E1, E5",
    story: calm(1, 1, [
      ...fill(1000, 2, 1),
      { do: "still", at: 2000, server: 1, lasts: 20_000 },
      killed(2100),
      { do: "journal", at: 2200, server: 1, how: "client id answers late", times: 2 },
      edit(2300, "Ann", 3, "create", 3),
    ]),
  },
  {
    name: "a server is killed while it stands still, and the next one stands still for less",
    rule: "E1, E5",
    story: calm(1, 1, [
      ...fill(1000, 2, 1),
      { do: "still", at: 2000, server: 1, lasts: 20_000 },
      killed(2100),
      { do: "journal", at: 2200, server: 1, how: "client id answers late", times: 2 },
      edit(2300, "Ann", 3, "create", 3),
      { do: "still", at: 8000, server: 1, lasts: 1500 },
    ]),
  },
  {
    name: "a server that closes while it opens the canvas welcomes nobody",
    rule: "O2",
    story: calm(1, 1, [
      {
        ...{ do: "kill", at: 0, server: 1, when: "at the claim", down: 500, vanishes: false },
        gently: true,
      },
      edit(6000, "Ann", 1, "create", 1),
    ]),
  },
  {
    name: "a page that gets no core says so, and stops saying it when one opens",
    rule: "E9",
    story: calm(1, 1, [
      ...Array.from({ length: 5 }, () => noCore(500)),
      { do: "page core", at: 900, tab: 1 },
      edit(1000, "Bo", 1, "create", 1),
    ]),
  },
  {
    name: "a number that stopped the core belongs to no other edit",
    rule: "E3, R3",
    story: calm(1, 1, [
      { do: "old copy", at: 900, tab: 1, lasts: 3100 },
      edit(1000, "Ann", 1, "trap", 1),
      edit(7000, "Ann", 2, "create", 1),
    ]),
  },
  {
    name: "after the minute, a room decides no edit before an older one that it dropped",
    rule: "E6, R3",
    story: {
      ...calm(1, 1, [
        edit(1000, "Ann", 1, "trap", 1),
        { do: "close", at: 5000, tab: 1, lasts: 100, crashes: false, forGood: false },
        edit(57_000, "Ann", 2, "create", 2),
        edit(63_000, "Ann", 3, "move", 2),
      ]),
      lasts: 64_000,
    },
  },
  {
    name: "a device that goes back twice does not call a stored edit refused",
    rule: "E4",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "move", 1),
      { do: "old copy", at: 1012, tab: 1, lasts: 4500 },
      edit(1100, "Ann", 2, "create", 1),
      { do: "kill", at: 3100, server: 1, when: "now", down: 2458, vanishes: false, gently: false },
      { do: "old copy", at: 5100, tab: 1, lasts: 5600 },
    ]),
  },
  {
    name: "a group that is split keeps its place before the edits that came later",
    rule: "E3",
    story: calm(1, 1, [
      { do: "journal", at: 999, server: 1, how: "not stored, answer unknown", times: 1 },
      { do: "journal", at: 999, server: 1, how: "group too large", times: 5 },
      edit(1000, "Ann", 1, "create", 1),
      edit(1010, "Bo", 2, "create", 2),
      edit(1020, "Ann", 3, "move", 1),
      edit(1117, "Bo", 4, "move", 2),
    ]),
  },
  {
    name: "edits of two people that wait are tried in the order in which they came",
    rule: "E3",
    story: calm(1, 1, [
      { do: "journal", at: 999, server: 1, how: "stored, answer late", times: 1 },
      edit(1000, "Ann", 1, "create", 1),
      edit(1040, "Ann", 2, "create", 2),
      edit(1080, "Bo", 3, "move", 2),
    ]),
  },
  {
    name: "a page sends its open edits again in their own order",
    rule: "E3",
    story: calm(1, 1, [
      { do: "kill", at: 900, server: 1, when: "now", down: 3000, vanishes: false, gently: false },
      edit(1000, "Ann", 1, "create", 1),
      edit(1100, "Ann", 2, "move", 1),
    ]),
  },
  {
    name: "a device goes back to a copy with an edit like one that the page has made since",
    rule: "E4",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "nothing", 1),
      { do: "old copy", at: 2000, tab: 1, lasts: 3000 },
      edit(2500, "Ann", 2, "nothing", 1),
      { do: "old copy", at: 3000, tab: 1, lasts: 6000 },
      { do: "decide", at: 7000, tab: 1, how: "send", item: 0, id: 3 },
    ]),
  },
  {
    name: "a server forgot an edit, and the device goes back to a copy that says so",
    rule: "E4",
    story: calm(1, 1, [
      { do: "old copy", at: 900, tab: 1, lasts: 3100 },
      edit(1000, "Ann", 1, "nothing", 1),
      edit(2000, "Ann", 2, "move", 1),
      edit(5000, "Ann", 3, "nothing", 1),
      { do: "old copy", at: 6000, tab: 1, lasts: 1000 },
    ]),
  },
  {
    name: "a server has forgotten the older edit of a device that goes back",
    rule: "E4",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      edit(1001, "Ann", 2, "create", 2),
      { do: "old copy", at: 1015, tab: 1, lasts: 9000 },
      { do: "journal", at: 1025, server: 1, how: "stored, answer late", times: 1 },
      { do: "cut", at: 1100, tab: 1, how: "clean" },
    ]),
  },
  {
    name: "a page hears that its older edit is forgotten after its device goes back",
    rule: "E4",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "nothing", 1),
      { do: "old copy", at: 1015, tab: 1, lasts: 9000 },
      { do: "journal", at: 1025, server: 1, how: "stored, answer late", times: 1 },
      edit(2000, "Ann", 2, "create", 2),
      { do: "cut", at: 9000, tab: 1, how: "clean" },
    ]),
  },
  {
    name: "a page that sends an edit again hears only the answer to that one",
    rule: "E3",
    story: {
      ...calm(1, 1, [
        edit(3000, "Ann", 1, "set a field twice", 5),
        { do: "journal", at: 4000, server: 1, how: "not stored, answer lost", times: 6 },
        edit(24_000, "Ann", 2, "create", 3),
        edit(29_000, "Ann", 3, "move", 4),
        { do: "old copy", at: 29_000, tab: 1, lasts: 7606 },
        { do: "decide", at: 41_000, tab: 1, how: "send", item: 0, id: 4 },
      ]),
      ...{ tabs: 1, lasts: 41_001 },
    },
  },
  {
    name: "a room stores no edit twice when its number comes late in a group",
    rule: "E4",
    story: {
      ...calm(1, 1, [
        { do: "journal", at: 1000, server: 1, how: "stored, answer lost", times: 5 },
        edit(1000, "Ann", 1, "create", 2),
        { do: "message", at: 4000, tab: 1, way: "up", how: "drop" },
        edit(5000, "Ann", 2, "move", 5),
        edit(5000, "Ann", 3, "move", 1),
        edit(5000, "Ann", 4, "create", 5),
        edit(5000, "Ann", 5, "move", 2),
        edit(6000, "Ann", 6, "move", 2),
      ]),
      ...{ seed: 3093, tabs: 1 },
    },
  },
  {
    name: "a page takes over a closed tab only when that tab writes nothing more",
    rule: "E1",
    story: {
      ...{ seed: 8188, calm: false, tabs: 3, servers: 1, last: 1, lasts: 30_000 },
      steps: [
        edit(6000, "Ann", 10, "move", 3),
        edit(8000, "Cem", 4, "move", 3),
        edit(11_000, "Ann", 8, "move", 5),
        { do: "cut", at: 13_000, tab: 2, how: "clean" },
        edit(13_000, "Bo", 12, "move", 5),
        edit(13_000, "Bo", 1, "create", 1),
        { do: "close", at: 13_100, tab: 2, lasts: 1293, crashes: true, forGood: true },
        edit(16_000, "Ann", 11, "move", 4),
        edit(16_000, "Bo", 13, "move", 1),
      ],
    },
  },
  {
    name: "a page that crashes after it took over a closed tab lists each edit once",
    rule: "E1",
    story: {
      ...{ seed: 9111, calm: false, tabs: 2, servers: 1, last: 1, lasts: 31_000 },
      steps: [
        edit(2000, "Bo", 4, "move", 5),
        { do: "slow", at: 4000, tab: 2, ms: 1013, lasts: 1000 },
        edit(4000, "Bo", 7, "move", 1),
        edit(4000, "Bo", 18, "move", 5),
        edit(4400, "Bo", 19, "create", 5),
        { do: "close", at: 4400, tab: 2, lasts: 525, crashes: false, forGood: true },
        { do: "journal", at: 5000, server: 1, how: "stored, answer unknown", times: 5 },
        edit(6000, "Ann", 1, "create", 1),
        edit(7900, "Ann", 8, "create", 2),
        edit(8000, "Bo", 14, "move", 5),
        edit(8000, "Bo", 12, "move", 2),
        edit(9000, "Bo", 9, "move", 5),
        {
          do: "moment",
          at: 13_000,
          tab: 2,
          when: "after a write",
          how: "crash",
          skip: 0,
          lasts: 937,
        },
      ],
    },
  },
  {
    name: "a page that lost its connection before it took an answer need not wait for a minute",
    rule: "R3",
    story: {
      ...calm(1, 1, [
        { do: "trap", at: 500, server: 1, how: "any" },
        edit(1000, "Ann", 1, "create", 1),
        edit(1120, "Ann", 2, "create", 2),
        { do: "device", at: 1120, tab: 1, ms: 700, lasts: 1000 },
        {
          do: "kill",
          at: 1500,
          server: 1,
          when: "now",
          down: 2500,
          vanishes: false,
          gently: false,
        },
        edit(9000, "Ann", 3, "create", 3),
      ]),
      ...{ seed: 75, tabs: 1 },
    },
  },
  {
    name: "a room that stops leaves the room of another canvas alone",
    rule: "E9",
    story: {
      ...calm(1, 1, [
        edit(1000, "Ann", 1, "create", 1),
        edit(1000, "Bo", 2, "create", 1),
        { do: "trap", at: 2000, server: 1, how: "any" },
        edit(2100, "Ann", 3, "move", 1),
        { do: "cut", at: 4000, tab: 3, how: "clean" },
        edit(6000, "Cem", 4, "create", 2),
      ]),
      ...{ tabs: 3, homes: [1, 2, 2] },
    },
  },
  {
    name: "a page whose device went back does not hear the answer to its older edit",
    rule: "E3",
    story: {
      ...{ seed: 1258, calm: false, tabs: 1, servers: 1, last: 1, lasts: 10_000 },
      steps: [
        edit(600, "Ann", 15, "move", 2),
        { do: "cut", at: 700, tab: 1, how: "half-open" },
        edit(2000, "Ann", 16, "move", 2),
        { do: "old copy", at: 2300, tab: 1, lasts: 1147 },
        edit(3000, "Ann", 5, "move", 5),
        edit(3000, "Ann", 6, "move", 3),
        { do: "trap", at: 3000, server: 1, how: "any" },
        edit(4800, "Ann", 4, "move", 2),
        edit(5000, "Ann", 3, "move", 4),
        { do: "journal", at: 5000, server: 1, how: "unavailable", times: 6 },
        edit(5000, "Ann", 17, "move", 5),
        edit(5000, "Ann", 11, "move", 1),
        edit(5000, "Ann", 2, "create", 2),
        edit(6000, "Ann", 10, "move", 4),
        { do: "full", at: 7000, tab: 1, times: 2, stays: false },
      ],
    },
  },
  {
    name: "a server refuses only after the journal could say that it owns the canvas",
    rule: "J8",
    story: calm(1, 1, [
      { do: "journal", at: 900, server: 1, how: "question fails", times: 1 },
      edit(1000, "Ann", 1, "move", 5),
      { do: "journal", at: 3000, server: 1, how: "question unanswered", times: 1 },
      edit(3100, "Bo", 2, "move", 5),
    ]),
  },
  {
    name: "a server that lost its canvas does not refuse an edit that is stored",
    rule: "J8, J9",
    story: calm(2, 1, [
      { do: "route", at: 900, tab: 1, server: 2 },
      { do: "cut", at: 1000, tab: 1, how: "clean" },
      edit(4000, "Ann", 1, "create", 4),
      edit(5000, "Ann", 2, "move", 4),
      { do: "cut", at: 5022, tab: 1, how: "half-open" },
      { do: "route", at: 5500, tab: 1, server: 1 },
      { do: "close", at: 6000, tab: 1, lasts: 1000, crashes: true, forGood: false },
    ]),
  },
  {
    name: "a server that lost its canvas does not refuse a good edit",
    rule: "J8, J9",
    story: calm(2, 1, [
      edit(500, "Ann", 3, "create", 1),
      { do: "route", at: 900, tab: 1, server: 2 },
      { do: "cut", at: 1000, tab: 1, how: "clean" },
      edit(4000, "Ann", 1, "create", 3),
      edit(6000, "Bo", 2, "move", 3),
    ]),
  },
  {
    name: "a server that lost its canvas turns away a page that is ahead of it",
    rule: "E9, O2",
    story: calm(2, 2, [
      { do: "visit", at: 1000, server: 2 },
      edit(2000, "Ann", 1, "create", 2),
      edit(3000, "Bo", 2, "move", 5),
    ]),
  },
  {
    name: "a server that lost its canvas shows an old one as live",
    rule: "O2, O3",
    story: calm(2, 2, [
      { do: "route", at: 1000, tab: 1, server: 2 },
      { do: "cut", at: 1100, tab: 1, how: "clean" },
      edit(5000, "Bo", 1, "create", 2),
      { do: "close", at: 6000, tab: 2, lasts: 0, crashes: true, forGood: false },
    ]),
  },
  {
    name: "a server that lost its canvas never answers an edit",
    rule: "E3, O2",
    story: calm(2, 1, [
      { do: "route", at: 900, tab: 1, server: 2 },
      { do: "cut", at: 1000, tab: 1, how: "clean" },
      edit(4000, "Ann", 1, "create", 1),
      edit(11_999, "Ann", 2, "create", 3),
    ]),
  },
  {
    name: "two servers with one page each settle on one owner",
    rule: "O2, O9",
    story: calm(2, 1, [
      { do: "route", at: 0, tab: 2, server: 2 },
      { do: "cut", at: 100, tab: 2, how: "clean" },
      ...[1000, 6000, 11_000, 16_000].map((at, index) => edit(at, "Ann", index + 1, "move", 1)),
      edit(8000, "Bo", 5, "create", 2),
    ]),
  },
  {
    name: "a server that stood still shows nothing of a canvas that another one took",
    rule: "O3",
    story: {
      ...calm(2, 2, [
        edit(1000, "Ann", 1, "create", 1),
        { do: "still", at: 2000, server: 1, lasts: 10_000 },
        { do: "route", at: 2100, tab: 2, server: 2 },
        { do: "cut", at: 2200, tab: 2, how: "clean" },
        edit(4000, "Bo", 2, "create", 2),
        edit(11_000, "Ann", 3, "move", 1),
      ]),
      lasts: 20_000,
    },
  },
  {
    name: "a server that stood still goes on when nobody took its canvas",
    rule: "O2, O3",
    story: {
      ...calm(1, 1, [
        edit(1000, "Ann", 1, "create", 1),
        { do: "still", at: 2000, server: 1, lasts: 10_000 },
        edit(9000, "Bo", 2, "create", 2),
      ]),
      lasts: 20_000,
    },
  },
  {
    name: "a page keeps its edit while its only server cannot reach the journal",
    rule: "O3, O7",
    story: {
      ...calm(1, 1, [
        edit(1000, "Ann", 1, "create", 1),
        { do: "outage", at: 2000, server: 1, lasts: 58_000 },
        edit(3000, "Bo", 2, "create", 2),
      ]),
      lasts: 70_000,
    },
  },
  {
    name: "everybody leaves for longer than a minute, one of them with an edit on its way",
    rule: "R6",
    story: {
      ...calm(1, 1, [
        ...fill(1000, 5, 1),
        edit(3990, "Ann", 6, "move", 1),
        { do: "close", at: 4000, tab: 1, lasts: 70_000, crashes: false, forGood: false },
        { do: "close", at: 4000, tab: 2, lasts: 70_000, crashes: true, forGood: false },
        edit(76_000, "Bo", 7, "move", 1),
        edit(76_000, "Ann", 8, "move", 2),
      ]),
      lasts: 80_000,
    },
  },
  {
    name: "a saved edit of a closed tab stays away once the person has seen it",
    rule: "E4",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "close", at: 1011, tab: 1, lasts: 100, crashes: true, forGood: true },
      { do: "device", at: 1012, tab: 1, ms: 1000, lasts: 9000 },
      { do: "decide", at: 6500, tab: 1, how: "see", item: 0, id: 0 },
    ]),
  },
  {
    name: "a page whose device is full hears of each change of its list",
    rule: "E4",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "move", 1),
      { do: "full", at: 3000, tab: 1, times: 2, stays: false },
      { do: "decide", at: 4000, tab: 1, how: "send", item: 0, id: 2 },
      { do: "decide", at: 5000, tab: 1, how: "drop", item: 0, id: 0 },
    ]),
  },
  {
    name: "a page whose device stays full is live after a refusal",
    rule: "E9",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "move", 1),
      { do: "full", at: 1016, tab: 1, times: 1, stays: true },
    ]),
  },
  {
    name: "a page whose device stays full is live with an edit that it has not sent",
    rule: "E9",
    story: calm(1, 1, [
      { do: "cut", at: 900, tab: 1, how: "clean" },
      edit(1000, "Ann", 1, "create", 1),
      { do: "full", at: 1008, tab: 1, times: 1, stays: true },
    ]),
  },
  {
    name: "an undo that meets a card which the run has just created is refused",
    rule: "U7",
    story: {
      ...calm(1, 1, [
        { do: "run", at: 1000, tab: 1, how: "start", of: 1, id: 1 },
        edit(1500, "Ann", 2, "move", 1),
        { do: "slow", at: 2900, tab: 2, ms: 500, lasts: 1000 },
        edit(3000, "Ann", 3, "create", 1),
        { do: "run", at: 3100, tab: 2, how: "undo", of: 1, id: 4 },
      ]),
      agents: [2, 0],
    },
  },
  {
    name: "an edit is refused before one of another client that waits for the look",
    rule: "E3",
    story: {
      ...calm(2, 2, [
        { do: "slow", at: 200, tab: 2, ms: 4838, lasts: 11_396 },
        edit(1000, "Ann", 18, "create", 5),
        { do: "journal", at: 2000, server: 1, how: "question unanswered", times: 1 },
        edit(2000, "Ann", 15, "move", 2),
        edit(2000, "Bo", 10, "create and delete", 2),
      ]),
      ...{ seed: 16_062, lasts: 5000 },
    },
  },
  {
    name: "an edit that an older server refused is stored after the undo",
    rule: "E14",
    story: {
      ...calm(2, 2, [
        { do: "run", at: 300, tab: 2, how: "start", of: 2, id: 36 },
        edit(1000, "Ann", 3, "move", 4),
        { do: "silence", at: 1000, tab: 1 },
        edit(2000, "Ann", 12, "create", 4),
        { do: "run", at: 3000, tab: 1, how: "undo", of: 2, id: 41 },
      ]),
      ...{ seed: 3027, agents: [0, 1], lasts: 9000 },
    },
  },
  {
    name: "a dismissed note stays in the record of a closed tab while the device is full",
    rule: "E5",
    story: {
      ...calm(2, 1, [
        edit(3000, "Ann", 1, "create", 1),
        edit(4000, "Ann", 10, "create", 2),
        edit(4000, "Ann", 12, "move", 3),
        edit(4000, "Ann", 22, "move", 1),
        edit(4000, "Ann", 16, "move", 1),
        edit(5000, "Ann", 15, "move", 4),
        edit(5000, "Ann", 2, "create", 2),
        edit(5000, "Ann", 17, "move", 4),
        edit(6000, "Ann", 5, "create and delete", 5),
        { do: "cut", at: 7000, tab: 1, how: "clean" },
        { do: "close", at: 7100, tab: 1, lasts: 578, crashes: false, forGood: true },
        { do: "full", at: 8600, tab: 1, times: 1, stays: true },
        { do: "decide", at: 12_000, tab: 1, how: "see", item: 0, id: 31 },
      ]),
      ...{ seed: 112, calm: false, tabs: 1, lasts: 12_001 },
    },
  },
  {
    name: "a person's edit is refused before a change of an agent that waits after a takeover",
    rule: "H5",
    story: {
      ...calm(2, 2, [
        { do: "run", at: 200, tab: 2, how: "start", of: 2, id: 31 },
        killed(1600),
        edit(1700, "Bo", 1, "create", 1),
        edit(5000, "Ann", 2, "move", 1),
        edit(9000, "Ann", 3, "move", 1),
      ]),
      ...{ seed: 8127, agents: [0, 1] },
    },
  },
  {
    name: "an edit is refused before one of another client that waits for its turn",
    rule: "E3",
    story: {
      ...calm(2, 1, [
        edit(200, "Cem", 18, "create", 2),
        { do: "still", at: 1000, server: 1, lasts: 2348 },
        edit(1000, "Cem", 12, "spoil good changes", 2),
        edit(2000, "Cem", 6, "move", 1),
        edit(2000, "Cem", 15, "create", 1),
        edit(3000, "Bo", 10, "move", 1),
      ]),
      ...{ seed: 249_762_491, calm: false, tabs: 3, lasts: 3856 },
    },
  },
  {
    name: "a welcome that waited for the claim leaves together with the entry that it does not name",
    rule: "O3",
    story: {
      ...calm(1, 1, [
        edit(1000, "Cem", 1, "create", 1),
        { do: "still", at: 1100, server: 1, lasts: 6629 },
      ]),
      ...{ seed: 499_520_124, calm: false, tabs: 3 },
    },
  },
  {
    name: "a room does not open in time, because an outage makes its reads fail one after another",
    rule: "J12",
    story: {
      ...calm(1, 1, [{ do: "outage", at: 110, server: 1, lasts: 23_248 }]),
      ...{ seed: 499_616_119, calm: false, tabs: 4, lasts: 32_000 },
      ...{ homes: [1, 1, 2, 1], authors: [1, 2, 1, 4], agents: [2, 0, 0, 0] },
    },
  },
  {
    name: "the only room of a server does not open in time, because its reads fail in an outage",
    rule: "J12",
    story: {
      ...calm(1, 1, [{ do: "outage", at: 800, server: 1, lasts: 21_000 }]),
      ...{ seed: 499_629_355, calm: false, tabs: 1, homes: [2], lasts: 31_866 },
    },
  },
  {
    name: "an edit that a server without its canvas refused and never answered is stored after the undo",
    rule: "E14",
    story: {
      ...calm(2, 2, [
        { do: "run", at: 200, tab: 2, how: "start", of: 2, id: 22 },
        { do: "still", at: 1000, server: 1, lasts: 4681 },
        edit(1000, "Ann", 6, "move", 5),
        edit(1000, "Ann", 15, "move", 1),
        { do: "journal", at: 1000, server: 1, how: "stored, call throws", times: 5 },
        edit(2000, "Ann", 1, "create", 1),
        { do: "run", at: 3000, tab: 1, how: "undo", of: 2, id: 26 },
      ]),
      ...{ seed: 249_763_765, agents: [0, 1], lasts: 7000 },
    },
  },
  {
    name: "a release reaches the room after its grant expired during a journal outage",
    rule: "H1, H11",
    story: {
      ...calm(1, 1, [
        { do: "outage", at: 1000, server: 1, lasts: 6000 },
        inHand(1000, 5, 3856, 11),
        edit(1500, "Ann", 2, "create", 2),
        edit(4000, "Bo", 9, "move", 5),
        { do: "stall", at: 4800, tab: 1, way: "up", lasts: 4031 },
      ]),
      seed: 1187,
      agents: [0, 1],
      lasts: 11_806,
    },
  },
  {
    name: "a hold runs out while the questions of its page stand still, and then an agent goes on",
    rule: "H8",
    story: heldStories.stalled,
  },
  {
    name: "a server dies, and a person who does not hear of it keeps the card",
    rule: "H5",
    story: heldStories.takenOver,
  },
  {
    name: "a page whose clock is too slow stops believing in time",
    rule: "H6",
    story: heldStories.countedSlowly,
  },
  {
    name: "an undo leaves the card that somebody holds",
    rule: "H10",
    story: heldStories.undone,
  },
  {
    name: "a person grabs a card while the undo of its change is being stored",
    rule: "H2",
    story: heldStories.grabbedMeanwhile,
  },
  {
    name: "a page that reads nothing hears late of its hold, and an agent goes on beside it",
    rule: "H12",
    story: heldStories.toldLate,
  },
  {
    name: "a person grabs a card beside an agent that never stops",
    rule: "H12",
    story: heldStories.alwaysAnAgent,
  },
  {
    name: "a release waits for an edit that the server asks the journal about",
    rule: "H11, E3",
    story: heldStories.releasedEarly,
  },
  {
    name: "after a crash a change waits for the start while the page checks closed tabs",
    rule: "E14",
    story: {
      ...{ seed: 125, calm: true, tabs: 1, servers: 1, last: 1, agents: [2], lasts: 21_001 },
      steps: [
        {
          do: "kill",
          at: 13_000,
          server: 1,
          down: 2144,
          vanishes: true,
          gently: false,
          when: "now",
        },
        { do: "run", at: 13_000, tab: 1, how: "start", of: 1, id: 26 },
        edit(16_000, "Ann", 7, "move", 3),
        { do: "close", at: 21_000, tab: 1, crashes: true, lasts: 1163, forGood: false },
      ],
    },
  },
  {
    name: "a changed retry waits for a new lookup when the connection ends before its turn",
    rule: "E5",
    story: {
      ...calm(2, 1, [
        { do: "cut", at: 3000, tab: 1, how: "clean" },
        edit(3000, "Ann", 2, "create", 2),
        { do: "close", at: 3400, tab: 1, lasts: 139, crashes: true, forGood: true },
        edit(12_000, "Ann", 3, "move", 5),
        { do: "decide", at: 12_000, tab: 1, how: "send", item: 0, id: 21 },
      ]),
      ...{ seed: 249_819_354, tabs: 1, lasts: 12_001 },
    },
  },
  {
    name: "Bo changes a second closed-tab edit just before the connection drops",
    rule: "E5",
    story: {
      ...calm(2, 1, [
        edit(1000, "Bo", 9, "move", 3),
        edit(1400, "Bo", 11, "move", 5),
        edit(1400, "Bo", 18, "move", 4),
        { do: "close", at: 1600, tab: 2, lasts: 1563, crashes: true, forGood: true },
        edit(4300, "Bo", 13, "move", 1),
        { do: "decide", at: 10_000, tab: 2, how: "drop", item: 0, id: 36 },
        { do: "decide", at: 10_700, tab: 2, how: "send", item: 1, id: 37 },
      ]),
      ...{ seed: 249_824_371, calm: false, lasts: 10_701 },
    },
  },
  {
    name: "two reads fail before the room runs out of time on the third",
    rule: "J12",
    story: {
      ...calm(2, 1, [{ do: "outage", at: 300, server: 1, lasts: 29_610 }]),
      ...{ seed: 249_824_491, calm: false, tabs: 1, lasts: 31_000 },
    },
  },
  {
    name: "the core stops while a person changes and sends again what a closed tab left",
    rule: "E5",
    story: {
      ...{ seed: 499_621_187, calm: false, tabs: 1, servers: 1, last: 1, lasts: 20_001 },
      steps: [
        {
          do: "kill",
          at: 10_200,
          server: 1,
          when: "now",
          down: 481,
          vanishes: false,
          gently: false,
        },
        edit(12_000, "Ann", 4, "move", 3),
        { do: "close", at: 12_400, tab: 1, lasts: 1685, crashes: true, forGood: true },
        { do: "page core", at: 20_000, tab: 1 },
        { do: "decide", at: 20_000, tab: 1, how: "send", item: 0, id: 19 },
      ],
    },
  },
  {
    name: "a page closes after a drop, before the device has the same edit again",
    rule: "E5",
    story: {
      ...{ seed: 499_609_294, calm: false, tabs: 1, servers: 1, last: 1, lasts: 8601 },
      steps: [
        edit(4000, "Ann", 1, "create", 1),
        edit(4000, "Ann", 3, "move", 2),
        { do: "decide", at: 7000, tab: 1, how: "drop", item: 0, id: 17 },
        { do: "device", at: 7000, tab: 1, ms: 767, lasts: 1324 },
        { do: "decide", at: 7000, tab: 1, how: "send", item: 0, id: 18 },
        { do: "close", at: 8600, tab: 1, lasts: 3725, crashes: false, forGood: false },
      ],
    },
  },
  {
    name: "a server that starts again waits for its dead claim while a late batch extends it",
    rule: "O9",
    story: {
      ...{ seed: 901_809, calm: true, tabs: 1, servers: 1, last: 1, lasts: 10_000 },
      steps: [
        {
          do: "kill",
          at: 3000,
          server: 1,
          when: "during the commit",
          down: 162,
          vanishes: false,
          gently: false,
        },
        edit(5000, "Ann", 4, "make a group", 1),
        { do: "outage", at: 6000, server: 1, lasts: 1000 },
      ],
    },
  },
  {
    name: "a closed tab finishes while a start or an undo goes on",
    rule: "E14",
    story: {
      ...{
        seed: 951_044,
        calm: false,
        tabs: 4,
        agents: [2, 0, 0, 0],
        servers: 2,
        last: 1,
        lasts: 34_000,
      },
      steps: [
        { do: "close", at: 14_000, tab: 1, lasts: 621, crashes: true, forGood: false },
        { do: "edit", at: 16_700, tab: 3, act: "move", card: 3, id: 4 },
        { do: "edit", at: 16_700, tab: 3, act: "create", card: 2, id: 2 },
        { do: "close", at: 17_000, tab: 3, lasts: 1253, crashes: true, forGood: true },
        { do: "edit", at: 19_000, tab: 3, act: "create", card: 1, id: 1 },
        { do: "edit", at: 19_000, tab: 2, act: "move", card: 4, id: 5 },
        { do: "close", at: 19_200, tab: 3, lasts: 28, crashes: true, forGood: true },
      ],
    },
  },
];

export type Known = Fixed & {
  readonly issues: string;
  /** Every failure of the story, so that a new one cannot hide behind a known one. */
  readonly seen: ReadonlyArray<string>;
};

/** These break a rule that is not built yet, or show a bug that is not fixed yet. */
export const known: ReadonlyArray<Known> = [];
