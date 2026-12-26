import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { leaseModel } from "./model.ts";
import type { Config, Guard, LeasePromise } from "./state.ts";
import { leaseStories } from "./stories.ts";

type Input = Partial<Omit<Config, "has" | "without">> & Partial<Config["has"]>;

const configOf = (input: Input, without: ReadonlyArray<Guard>): Config => {
  const { claim = 2, hold = 2, margin = 0, missedTicks = 0, wait = claim + margin } = input;
  const { ann = true, vic = false, news = false, relay = false } = input;
  const { undo = false, storedHolds = false, drop = false, queue = false } = input;
  const { stops = false } = input;

  return {
    claim,
    hold,
    margin,
    missedTicks,
    wait,
    has: { ann, vic, news, relay, undo, storedHolds, drop, queue, stops },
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
    model: leaseModel(configOf(input, without)),
    guarded: leaseModel(configOf(input, [])),
    expected: { tag: "holds", states, steps },
    without,
    isWide,
  });

const seenByPeople: ReadonlyArray<LeasePromise> = [
  "an agent overwrites a held card",
  "an undo overwrites a held card",
  "a removed person gets something after the removal returned",
  "a server without a claim sends an agent's edit to a person",
  "a hold outlives its holder",
  "an agent gets in between Ann's edit and her release",
  "an agent goes before a hold that waits",
];

const breaks = (
  name: string,
  without: ReadonlyArray<Guard>,
  input: Input = {},
  right: Input = input,
  watched: ReadonlyArray<LeasePromise> = seenByPeople,
): Case =>
  caseOf({
    name,
    model: leaseModel(configOf(input, without), watched),
    guarded: leaseModel(configOf(right, [])),
    watchedWhole: leaseModel(configOf(input, without)),
    expected: storyOf(leaseStories, name),
    without,
  });

const wide = { isWide: true };
const removal: Input = { ann: false, vic: true };
const withRelay: Input = { ...removal, relay: true };
const watcher: Input = { ...removal, news: true };
const undo: Input = { undo: true };
const stored: Input = { storedHolds: true };

const drop: Input = { drop: true };
const queue: Input = { queue: true };
const stops: Input = { stops: true };

const allGuards: ReadonlyArray<Case> = [
  holds("holds", {}, [50_210, 471_950]),
  holds("a claim and a hold of 3 ticks", { claim: 3, hold: 3 }, [179_483, 1_683_022], wide),
  holds("a hold that is shorter than the claim", { claim: 3 }, [136_898, 1_290_306]),
  holds("a removal", removal, [361, 2041]),
  holds("a removal with a relay", withRelay, [2699, 16_847]),
  holds("a person who watches an agent", watcher, [2240, 17_586]),
  holds("an undo", undo, [100_224, 922_676]),
  holds("an undo with 3 ticks", { undo: true, claim: 3, hold: 3 }, [360_408, 3_348_618], wide),
  holds("an undo with 4 ticks", { undo: true, claim: 4, hold: 4 }, [1_057_460, 9_891_586], wide),
  holds("an undo with 5 ticks", { undo: true, claim: 5, hold: 5 }, [2_691_844, 25_311_822], wide),
  holds("an undo with a short hold", { undo: true, claim: 4 }, [608_804, 5_722_572], wide),
  holds(
    "an undo with a hold that is longer than the claim",
    { undo: true, claim: 3, hold: 5 },
    [395_468, 3_653_860],
    wide,
  ),
  holds("slow clocks, a removal", { ...removal, missedTicks: 1, margin: 1 }, [1309, 9079]),
  holds("slow clocks", { missedTicks: 1, margin: 2 }, [1_072_082, 11_199_476], wide),
  holds(
    "slow clocks with 3 ticks",
    { missedTicks: 1, margin: 2, claim: 3, hold: 3 },
    [3_798_299, 40_930_692],
    wide,
  ),
  holds(
    "slow clocks and an undo",
    { undo: true, missedTicks: 1, margin: 2 },
    [2_162_708, 22_768_602],
    wide,
  ),
  holds("stored holds", stored, [88_953, 966_323]),
  holds("stored holds and an undo", { ...stored, undo: true }, [140_175, 1_472_793]),
  holds(
    "stored holds and an undo with 3 ticks",
    { ...stored, undo: true, claim: 3, hold: 3 },
    [416_377, 4_442_862],
    wide,
  ),
  holds(
    "stored holds and an undo with 4 ticks",
    { ...stored, undo: true, claim: 4, hold: 4 },
    [1_023_832, 11_020_284],
    wide,
  ),
  holds(
    "stored holds, an undo and slow clocks",
    { ...stored, undo: true, missedTicks: 1, margin: 2 },
    [1_660_604, 19_802_299],
    wide,
  ),
  holds("an edit just before the release", drop, [75_488, 693_704]),
  holds("a hold that waits", queue, [62_076, 595_590]),
  holds(
    "an edit before the release, a hold that waits and an undo",
    { ...drop, ...queue, undo: true },
    [175_012, 1_602_014],
    wide,
  ),
  holds("a planned stop", stops, [50_490, 514_276]),
  holds("a planned stop and a removal", { ...removal, ...stops }, [380, 2412]),
  holds("a planned stop and an undo", { ...stops, undo: true }, [101_064, 1_015_104], wide),
  holds(
    "a planned stop and slow clocks",
    { ...stops, missedTicks: 1, margin: 2 },
    [1_072_588, 12_225_720],
    wide,
  ),
];

const notNeeded: ReadonlyArray<Case> = [
  holds("a server without a claim grants holds", {}, [50_210, 471_950], {
    without: ["a server without a claim is quiet"],
  }),
  holds("agents wait one hold, and it is as long as a claim", { wait: 2 }, [50_210, 471_950]),
  holds("a removal with a relay waits only for the relay", withRelay, [2699, 17_051], {
    without: ["a removal waits after a takeover"],
  }),
];

const slow: Input = { missedTicks: 1 };

const beforeAnnHears: ReadonlyArray<LeasePromise> = [
  "a card changes after a hold on it was granted",
];

const withoutGuards: ReadonlyArray<Case> = [
  breaks(
    "a hold that Ann has not heard of, while an agent's edit is open",
    ["no new hold while an agent's edit is open"],
    {},
    {},
    beforeAnnHears,
  ),
  breaks(
    "a hold that Ann has not heard of, and a takeover",
    ["agents wait after a takeover"],
    {},
    {},
    beforeAnnHears,
  ),
  breaks(
    "a hold that Ann has not heard of, and an undo",
    ["an undo looks for holds"],
    undo,
    undo,
    beforeAnnHears,
  ),
  breaks("no fence", ["the journal checks the fence"]),
  breaks("no wait after a takeover", ["agents wait after a takeover"]),
  breaks("a hold that outlasts the claim", ["a hold ends before the claim"]),
  breaks("a hold while an agent's edit is open", ["no new hold while an agent's edit is open"]),
  breaks("agents do not look for holds", ["an agent's edit looks for holds"]),
  breaks("a hold without an end", ["a hold ends by itself"]),
  breaks("releases without a number", ["releases are numbered"]),
  breaks("a hold counts from the grant", ["a client counts a hold from its question"]),
  breaks("a wait of one hold", [], { claim: 3, wait: 2 }, { claim: 3 }),
  breaks(
    "a wait that is shorter than the claim",
    [],
    { claim: 3, hold: 3, wait: 2 },
    {
      claim: 3,
      hold: 3,
    },
  ),
  breaks("no clock margin", [], slow, { ...slow, margin: 2 }),
  breaks("a clock margin of 1", [], { ...slow, margin: 1 }, { ...slow, margin: 2 }),
  breaks("an old server sends to a removed person", ["a server without a claim is quiet"], removal),
  breaks("an old server sends an agent's edit", ["a server without a claim is quiet"], watcher),
  breaks("a removal returns at once", ["a removal waits after a takeover"], removal),
  breaks(
    "a removal without a clock margin",
    [],
    { ...removal, ...slow },
    {
      ...removal,
      ...slow,
      margin: 1,
    },
  ),
  breaks("a removal does not wait for relays", ["a removal waits for relays"], withRelay),
  breaks("a relay ignores a removal", ["a relay obeys a removal"], withRelay),
  breaks("an undo does not look for holds", ["an undo looks for holds"], undo),
  breaks("a hold while an undo is open", ["no new hold while an agent's edit is open"], undo),
  breaks("an undo right after a takeover", ["agents wait after a takeover"], undo),
  breaks("an undo without a fence", ["the journal checks the fence"], undo),
  breaks("the journal ignores stored holds", ["the journal looks for stored holds"], stored),
  breaks("an undo ignores stored holds", ["the journal looks for stored holds"], {
    ...stored,
    undo: true,
  }),
  breaks("a stored hold of an earlier grab", ["a stored hold belongs to one grab"], stored),
  breaks("a stored hold that outlasts the claim", ["a hold ends before the claim"], stored),
  breaks("a release that overtakes an edit", ["a release waits for the edits before it"], drop),
  breaks(
    "a hold that waits behind every edit",
    ["a hold that waits goes before the next group"],
    queue,
  ),
  breaks(
    "a planned stop while Ann holds the card",
    ["a canvas with a hold is not given back as free"],
    stops,
  ),
  breaks(
    "a planned stop while the server still waits",
    ["a server that still waits gives nothing back as free"],
    stops,
  ),
];

export const leaseCases: ReadonlyArray<Case> = [...allGuards, ...notNeeded, ...withoutGuards];
