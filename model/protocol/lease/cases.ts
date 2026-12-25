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

  return {
    claim,
    hold,
    margin,
    missedTicks,
    wait,
    has: { ann, vic, news, relay, undo, storedHolds, drop, queue },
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

const allGuards: ReadonlyArray<Case> = [
  holds("holds", {}, [56_138, 529_630]),
  holds("a claim and a hold of 3 ticks", { claim: 3, hold: 3 }, [202_621, 1_911_352], wide),
  holds("a hold that is shorter than the claim", { claim: 3 }, [157_508, 1_494_074]),
  holds("a removal", removal, [361, 2041]),
  holds("a removal with a relay", withRelay, [2699, 16_847]),
  holds("a person who watches an agent", watcher, [2240, 17_586]),
  holds("an undo", undo, [111_738, 1_035_890]),
  holds("an undo with 3 ticks", { undo: true, claim: 3, hold: 3 }, [405_442, 3_797_714], wide),
  holds("an undo with 4 ticks", { undo: true, claim: 4, hold: 4 }, [1_192_370, 11_247_708], wide),
  holds("an undo with 5 ticks", { undo: true, claim: 5, hold: 5 }, [3_032_956, 28_756_862], wide),
  holds("an undo with a short hold", { undo: true, claim: 4 }, [705_338, 6_692_384], wide),
  holds(
    "an undo with a hold that is longer than the claim",
    { undo: true, claim: 3, hold: 5 },
    [440_502, 4_102_956],
    wide,
  ),
  holds("slow clocks, a removal", { ...removal, missedTicks: 1, margin: 1 }, [1309, 9079]),
  holds("slow clocks", { missedTicks: 1, margin: 2 }, [1_242_980, 13_014_628], wide),
  holds(
    "slow clocks with 3 ticks",
    { missedTicks: 1, margin: 2, claim: 3, hold: 3 },
    [4_307_841, 46_449_928],
    wide,
  ),
  holds(
    "slow clocks and an undo",
    { undo: true, missedTicks: 1, margin: 2 },
    [2_501_526, 26_423_430],
    wide,
  ),
  holds("stored holds", stored, [98_825, 1_072_437]),
  holds("stored holds and an undo", { ...stored, undo: true }, [155_119, 1_633_155]),
  holds(
    "stored holds and an undo with 3 ticks",
    { ...stored, undo: true, claim: 3, hold: 3 },
    [467_017, 4_994_432],
    wide,
  ),
  holds(
    "stored holds and an undo with 4 ticks",
    { ...stored, undo: true, claim: 4, hold: 4 },
    [1_155_944, 12_470_958],
    wide,
  ),
  holds(
    "stored holds, an undo and slow clocks",
    { ...stored, undo: true, missedTicks: 1, margin: 2 },
    [1_951_780, 23_224_965],
    wide,
  ),
  holds("an edit just before the release", drop, [83_900, 774_344]),
  holds("a hold that waits", queue, [68_328, 656_834]),
  holds(
    "an edit before the release, a hold that waits and an undo",
    { ...drop, ...queue, undo: true },
    [192_166, 1_769_078],
    wide,
  ),
];

const notNeeded: ReadonlyArray<Case> = [
  holds("a server without a claim grants holds", {}, [56_138, 529_630], {
    without: ["a server without a claim is quiet"],
  }),
  holds("agents wait one hold, and it is as long as a claim", { wait: 2 }, [56_138, 529_630]),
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
];

export const leaseCases: ReadonlyArray<Case> = [...allGuards, ...notNeeded, ...withoutGuards];
