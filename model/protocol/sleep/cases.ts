import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { sleepModel } from "./model.ts";
import type { Config, Guard, SleepPromise } from "./state.ts";
import { sleepStories } from "./stories.ts";

type Input = Partial<Omit<Config, "has" | "without">> & Partial<Config["has"]>;

const configOf = (input: Input, without: ReadonlyArray<Guard>): Config => {
  const { check = 2, hold = 2, margin = 0, missedTicks = 0, wait = check + margin } = input;
  const { ann = false, removal = false, pass = false, restore = false } = input;
  const { old = true, storedEnd = false } = input;

  return {
    check,
    hold,
    margin,
    missedTicks,
    wait,
    has: { ann, removal, pass, old, restore, storedEnd },
    without: new Set(without),
  };
};

const holds = (
  name: string,
  input: Input,
  [states, steps]: readonly [states: number, steps: number],
  { isWide = false, without = [] }: { isWide?: boolean; without?: ReadonlyArray<Guard> } = {},
): Case =>
  caseOf({
    name,
    model: sleepModel(configOf(input, without)),
    guarded: sleepModel(configOf(input, [])),
    expected: { tag: "holds", states, steps },
    without,
    isWide,
  });

const breaks = (
  name: string,
  without: ReadonlyArray<Guard>,
  input: Input,
  {
    right = input,
    watched = null,
  }: { right?: Input; watched?: ReadonlyArray<SleepPromise> | null } = {},
): Case =>
  caseOf({
    name,
    model: sleepModel(configOf(input, without), watched),
    guarded: sleepModel(configOf(right, [])),
    watchedWhole: sleepModel(configOf(input, without)),
    expected: storyOf(sleepStories, name),
    without,
  });

const wide = { isWide: true };
const ann: Input = { ann: true };
const removal: Input = { removal: true };
const pass: Input = { pass: true };
const restore: Input = { restore: true };
const storedEnd: Input = { ann: true, storedEnd: true };
const slow: Input = { missedTicks: 1, margin: 1 };
const slower: Input = { missedTicks: 1, margin: 2 };

const seenByAnn = { watched: ["an agent overwrites a held card"] } as const;

const seenByVic = {
  watched: ["a removed person gets something after the removal returned"],
} as const;

const allGuards: ReadonlyArray<Case> = [
  holds("holds", ann, [25_269, 196_922]),
  holds("a check that lasts longer than a hold", { ...ann, check: 3 }, [77_625, 623_297]),
  holds(
    "a check of 5 ticks and a hold of 4",
    { ...ann, check: 5, hold: 4 },
    [1_046_057, 8_646_830],
    wide,
  ),
  holds("slow clocks", { ...ann, ...slower }, [713_449, 6_674_933], wide),
  holds("a removal", removal, [1757, 10_300]),
  holds("a removal and slow clocks", { ...removal, ...slow }, [7772, 52_524]),
  holds("a pass that ends", pass, [587, 3238]),
  holds("a removal and a pass that ends", { ...removal, ...pass }, [3179, 18_227]),
  holds("a restore", restore, [8503, 64_468]),
  holds("a restore and slow clocks", { ...restore, ...slow }, [45_472, 379_113], wide),
  holds("a restore and a pass that ends", { ...restore, ...pass }, [14_719, 109_913]),
  holds("holds and a restore", { ...ann, ...restore }, [318_360, 2_848_152], wide),
  holds(
    "holds, a removal and a pass that ends",
    { ...ann, ...removal, ...pass },
    [824_413, 7_181_298],
    wide,
  ),
  holds("a stored end of all holds", storedEnd, [101_361, 795_746]),
  holds("a stored end and a longer check", { ...storedEnd, check: 3 }, [279_684, 2_283_710], wide),
  holds(
    "a stored end and slow clocks",
    { ...storedEnd, ...slower, check: 1, hold: 1 },
    [759_836, 6_838_779],
    wide,
  ),
];

const notNeeded: ReadonlyArray<Case> = [
  holds(
    "a wait of one hold, and no old instance",
    { ...ann, old: false, check: 5, hold: 4, wait: 4 },
    [8548, 47_725],
  ),
  holds("a stored end, and a hold that outlasts the check", storedEnd, [141_160, 1_125_084], {
    isWide: true,
    without: ["a hold ends before the check runs out"],
  }),
];

const withoutGuards: ReadonlyArray<Case> = [
  breaks(
    "a wait of one hold",
    [],
    { ...ann, check: 5, hold: 4, wait: 4 },
    { right: { ...ann, check: 5, hold: 4 } },
  ),
  breaks(
    "no wait after a start without sockets",
    ["agents wait after a start without sockets"],
    ann,
  ),
  breaks(
    "no wait after a wake with open sockets",
    ["agents wait after a wake with open sockets"],
    ann,
  ),
  breaks("a wake goes on with the earlier wait", ["a wait begins again at each start"], {
    ...ann,
    old: false,
  }),
  breaks("a sleep while an edit waits", ["work that waits keeps the object awake"], ann),
  breaks("a timer that never ends", ["nothing else keeps the object awake"], ann),
  breaks("a hold that outlasts the check", ["a hold ends before the check runs out"], ann),
  breaks(
    "a check that counts from its answer, and a hold",
    ["a check counts from its question"],
    ann,
    seenByAnn,
  ),
  breaks(
    "a check that counts from its answer, and a removal",
    ["a check counts from its question"],
    removal,
    seenByVic,
  ),
  breaks(
    "a plain read in place of a check, and a hold",
    ["a check is more than a plain read"],
    ann,
    seenByAnn,
  ),
  breaks(
    "a plain read in place of a check, and a removal",
    ["a check is more than a plain read"],
    removal,
    seenByVic,
  ),
  breaks("an old instance acts without a check", ["an instance without a check is quiet"], {}),
  breaks(
    "an old instance sends without a check",
    ["an instance without a check is quiet"],
    removal,
    seenByVic,
  ),
  breaks("a removal returns at once", ["a removal waits after a start"], removal),
  breaks(
    "a removal that is asked again returns at once",
    ["a removal that is asked again waits too"],
    removal,
  ),
  breaks(
    "a removal without a clock margin",
    [],
    { ...removal, ...slow, margin: 0 },
    { right: { ...removal, ...slow }, ...seenByVic },
  ),
  breaks("a wake trusts the open sockets", ["a start asks the log who was removed"], removal),
  breaks(
    "a pass is checked only when the socket opens",
    ["each message looks at the end of the pass"],
    pass,
  ),
  breaks("an old instance stores an edit", ["the storage refuses an old instance"], ann, seenByAnn),
  breaks("a check without the history", ["a check compares the history"], restore),
  breaks("a commit without the history", ["a commit compares the history"], restore),
  breaks(
    "a wake takes a socket from before the restore",
    ["a start compares the history of each socket"],
    restore,
  ),
  breaks("a clock margin of 1", [], { ...ann, ...slow }, { right: { ...ann, ...slower } }),
  breaks("a hold without a stored end", ["a hold stays within its stored end"], storedEnd),
];

export const sleepCases: ReadonlyArray<Case> = [...allGuards, ...notNeeded, ...withoutGuards];
