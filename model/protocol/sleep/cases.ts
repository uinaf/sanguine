import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { sleepModel } from "./model.ts";
import type { Config, Guard, SleepPromise } from "./state.ts";
import { sleepStories } from "./stories.ts";

type Input = Partial<Omit<Config, "has" | "without">> & Partial<Config["has"]>;

const configOf = (input: Input, without: ReadonlyArray<Guard>): Config => {
  const { check = 2, hold = 2, margin = 0, missedTicks = 0, apart = 0 } = input;
  const { ahead = hold + 1, wait = null } = input;
  const { ann = false, removal = false, pass = false, restore = false, old = true } = input;

  return {
    check,
    hold,
    margin,
    missedTicks,
    apart,
    ahead,
    wait,
    has: { ann, removal, pass, old, restore },
    without: new Set(without),
  };
};

const holds = (
  name: string,
  input: Input,
  [states, steps]: readonly [states: number, steps: number],
  {
    isWide = false,
    without = [],
    watched = null,
  }: {
    isWide?: boolean;
    without?: ReadonlyArray<Guard>;
    watched?: ReadonlyArray<SleepPromise> | null;
  } = {},
): Case =>
  caseOf({
    name,
    model: sleepModel(configOf(input, without), watched),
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
    isWide = false,
  }: { right?: Input; watched?: ReadonlyArray<SleepPromise> | null; isWide?: boolean } = {},
): Case =>
  caseOf({
    name,
    model: sleepModel(configOf(input, without), watched),
    guarded: sleepModel(configOf(right, [])),
    watchedWhole: sleepModel(configOf(input, without)),
    expected: storyOf(sleepStories, name),
    without,
    isWide,
  });

const wide = { isWide: true };
const ann: Input = { ann: true, check: 1, hold: 1 };
const longer: Input = { ann: true };
const afterEachStart: Input = { ann: true, wait: 2 };
const slowStart: Input = { ann: true, missedTicks: 1, margin: 2 };
const removal: Input = { removal: true };
const pass: Input = { pass: true };
const restore: Input = { restore: true };
const apart: Input = { apart: 1, margin: 1 };
const slow: Input = { missedTicks: 1, margin: 1 };
const both: Input = { apart: 1, missedTicks: 1, margin: 2 };

const seenByAnn = { watched: ["an agent overwrites a held card"] } as const;

const seenByVic = {
  watched: ["a removed person gets something after the removal returned"],
} as const;

const allGuards: ReadonlyArray<Case> = [
  holds("holds", ann, [41_491, 352_883]),
  holds("a margin of 1 tick", { ...ann, margin: 1 }, [174_382, 1_470_483], wide),
  holds("a hold of 2 ticks", longer, [541_808, 4_695_960], wide),
  holds(
    "a check that lasts longer than a hold",
    { ...longer, check: 3 },
    [1_676_709, 14_946_864],
    wide,
  ),
  holds(
    "a moment that is no later than a hold",
    { ...longer, ahead: 2 },
    [334_936, 2_908_952],
    wide,
  ),
  holds("a moment that is far ahead", { ...longer, ahead: 5 }, [1_016_956, 8_870_800], wide),
  holds("two clocks that differ", { ...ann, ...apart }, [982_798, 8_463_711], wide),
  holds("slow clocks", { ...ann, ...slow }, [798_655, 7_655_850], wide),
  holds("slow clocks that differ", { ...ann, ...both }, [13_379_932, 130_397_086], wide),
  holds("holds and a restore", { ...ann, ...restore }, [470_513, 4_568_611], wide),
  holds(
    "holds, a restore and two clocks that differ",
    { ...ann, ...restore, ...apart },
    [13_305_525, 128_878_814],
    wide,
  ),
  holds(
    "holds, a removal and a pass that ends",
    { ...ann, ...removal, ...pass },
    [921_554, 8_714_964],
    wide,
  ),
  holds("a removal", removal, [1721, 10_101]),
  holds("a removal and slow clocks", { ...removal, ...slow }, [7610, 51_528]),
  holds("a pass that ends", pass, [561, 3106]),
  holds("a removal and a pass that ends", { ...removal, ...pass }, [3074, 17_650]),
  holds("a restore", restore, [11_725, 88_153]),
  holds("a restore and slow clocks", { ...restore, ...slow }, [70_169, 592_833], wide),
  holds("a restore and a pass that ends", { ...restore, ...pass }, [20_995, 155_879], wide),
];

const notTaken: ReadonlyArray<Case> = [
  holds("agents wait after each start, and no moment is stored", afterEachStart, [25_269, 196_922]),
  holds(
    "agents wait 5 ticks after each start",
    { ...afterEachStart, check: 5, hold: 4, wait: 5 },
    [1_046_057, 8_646_830],
    wide,
  ),
  holds(
    "agents wait one check and the margin, with slow clocks",
    { ...slowStart, wait: 4 },
    [713_449, 6_674_933],
    wide,
  ),
  holds(
    "a wait of one hold, and no old instance",
    { ...afterEachStart, old: false, check: 5, hold: 4, wait: 4 },
    [8548, 47_725],
  ),
];

const notNeeded: ReadonlyArray<Case> = [
  holds("a stored moment, and a hold that outlasts the check", longer, [795_811, 6_921_533], {
    isWide: true,
    without: ["a hold ends before the check runs out"],
  }),
  holds(
    "a stored moment, and a get that memory answers, for a hold",
    longer,
    [1_790_188, 15_853_122],
    {
      ...seenByAnn,
      isWide: true,
      without: ["a check is a write"],
    },
  ),
];

const withoutGuards: ReadonlyArray<Case> = [
  breaks("a hold without a stored moment", ["a moment is stored before a hold is granted"], ann),
  breaks("a grant before the moment is stored", ["a grant waits until the moment is stored"], ann),
  breaks("a hold that is renewed past the moment", ["a renewal looks at the moment too"], {
    ...longer,
    ahead: 2,
  }),
  breaks(
    "a start does not look at the moment",
    ["agents wait after a start until the stored moment"],
    ann,
  ),
  breaks(
    "a backup brings an old moment back",
    ["a restore stores the latest moment"],
    { ...ann, ...restore },
    seenByAnn,
  ),
  breaks(
    "two clocks that differ, and no margin",
    [],
    { ...ann, apart: 1 },
    { right: { ...ann, ...apart } },
  ),
  breaks(
    "a slow clock of Ann, and no margin",
    [],
    { ...ann, missedTicks: 1 },
    { right: { ...ann, ...slow }, ...seenByAnn },
  ),
  breaks(
    "slow clocks that differ, and a margin for one of them",
    [],
    { ...ann, ...both, margin: 1 },
    { right: { ...ann, ...both }, ...seenByAnn, isWide: true },
  ),
  breaks(
    "a wait that gets longer with each moment",
    ["a later moment does not make a wait longer"],
    { ...ann, margin: 1 },
  ),
  breaks(
    "an old instance stores a moment",
    ["the storage refuses an old instance"],
    ann,
    seenByAnn,
  ),
  breaks("a sleep while an edit waits", ["work that waits keeps the object awake"], ann),
  breaks("a timer that never ends", ["nothing else keeps the object awake"], ann),
  breaks(
    "a wait of one check, and a margin for one slow clock",
    [],
    { ...slowStart, wait: 3 },
    { right: { ...slowStart, wait: 4 }, ...seenByAnn },
  ),
  breaks(
    "the object counts a hold too short",
    ["the object counts a hold with the margin"],
    { ...ann, ...slow },
    seenByAnn,
  ),
  breaks(
    "a wait of one hold",
    [],
    { ...afterEachStart, check: 5, hold: 4, wait: 4 },
    { right: { ...afterEachStart, check: 5, hold: 4, wait: 5 } },
  ),
  breaks(
    "no stored moment, and a hold that outlasts the check",
    ["a hold ends before the check runs out"],
    afterEachStart,
  ),
  breaks(
    "a check that counts from its answer",
    ["a check counts from its question"],
    removal,
    seenByVic,
  ),
  breaks("a get that memory answers", ["a check is a write"], removal, seenByVic),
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
  breaks("a start trusts the open sockets", ["a start asks the log who was removed"], removal),
  breaks(
    "a pass is checked only when the socket opens",
    ["each message looks at the end of the pass"],
    pass,
  ),
  breaks("a check without the history", ["a check compares the history"], restore),
  breaks("a commit without the history", ["a commit compares the history"], restore),
  breaks(
    "a start takes a socket from before the restore",
    ["a start compares the history of each socket"],
    restore,
  ),
];

export const sleepCases: ReadonlyArray<Case> = [
  ...allGuards,
  ...notTaken,
  ...notNeeded,
  ...withoutGuards,
];
