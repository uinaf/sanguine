import type { Step, Story } from "./story.ts";
import type { What } from "./verdict.ts";

type Name = "Ann" | "Bo";

const tabs: Record<Name, number> = { Ann: 1, Bo: 2 };

type Act = Extract<Step, { do: "edit" }>["act"];

const edit = (at: number, who: Name, id: number, act: Act, card: number): Step => ({
  ...{ do: "edit", at, tab: tabs[who] },
  ...{ id, act, card },
});

const calm = (servers: number, last: number, steps: ReadonlyArray<Step>): Story => ({
  ...{ seed: 1, calm: true, tabs: 2, servers, last, lasts: 12_000 },
  steps: [...steps],
});

export type Fixed = { readonly name: string; readonly rule: string; readonly story: Story };

/** Played before the generated stories: bugs that the simulator once found, and rare moments. */
export const fixed: ReadonlyArray<Fixed> = [
  {
    name: "a page that crashes right after a refusal never sends that edit again",
    rule: "E4, E5",
    story: calm(1, 1, [
      { do: "device", at: 900, tab: 1, ms: 1000, lasts: 3000 },
      edit(1000, "Ann", 1, "move", 1),
      { do: "close", at: 3500, tab: 1, lasts: 3000, crashes: true },
      { do: "kill", at: 3600, server: 1, when: "now", down: 100, vanishes: false },
      edit(6000, "Bo", 2, "create", 1),
    ]),
  },
  {
    name: "a page whose device is full keeps its picture",
    rule: "E9",
    story: calm(1, 1, [
      edit(1000, "Ann", 1, "create", 1),
      { do: "full", at: 1999, tab: 1, times: 1 },
      edit(2000, "Bo", 2, "create", 2),
    ]),
  },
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
      { do: "full", at: 1012, tab: 1, times: 1 },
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
      { do: "full", at: 2021, tab: 1, times: 1 },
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
];

export type Known = Fixed & {
  readonly issues: string;
  readonly what: What;
  readonly seen: string;
};

/** These break a rule that nobody has built yet. The lab runs one server. */
export const known: ReadonlyArray<Known> = [
  {
    name: "a server that lost its canvas refuses an edit that is stored",
    rule: "R3",
    issues: "#120",
    story: calm(2, 1, [
      { do: "route", at: 900, tab: 1, server: 2 },
      { do: "cut", at: 1000, tab: 1, how: "clean" },
      edit(4000, "Ann", 1, "create", 4),
      edit(5000, "Ann", 2, "move", 4),
      { do: "cut", at: 5022, tab: 1, how: "half-open" },
      { do: "route", at: 5500, tab: 1, server: 1 },
      { do: "close", at: 6000, tab: 1, lasts: 1000, crashes: true },
    ]),
    what: "refused but stored",
    seen: 'Ann is told "objectMissing" for edit number 2, and it is entry 2',
  },
  {
    name: "a server that lost its canvas turns away a page that is ahead of it",
    rule: "E9, O2",
    issues: "#38",
    story: calm(2, 2, [
      { do: "visit", at: 1000, server: 2 },
      edit(2000, "Ann", 1, "create", 2),
      edit(3000, "Bo", 2, "move", 5),
    ]),
    what: "never live again",
    seen: "Ann is hello",
  },
  {
    name: "a server that lost its canvas shows an old one as live",
    rule: "O2, O3",
    issues: "#38",
    story: calm(2, 2, [
      { do: "route", at: 1000, tab: 1, server: 2 },
      { do: "cut", at: 1100, tab: 1, how: "clean" },
      edit(5000, "Bo", 1, "create", 2),
      { do: "close", at: 6000, tab: 2, lasts: 0, crashes: true },
    ]),
    what: "canvases differ",
    seen: "Ann sees:\nnothing\nThe log gives:\ncard card 2 { mark: edit 1 by Bo, place: edit 1 by Bo }",
  },
];
