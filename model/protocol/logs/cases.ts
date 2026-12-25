import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { logsModel } from "./model.ts";
import type { Budget, Config, Guard } from "./state.ts";
import { logsStories } from "./stories.ts";

const quiet: Budget = {
  crash: 0,
  takeover: 0,
  lostAnswer: 0,
  failure: 0,
  copy: 0,
  giveUp: 0,
  oldCopy: 0,
  restore: 0,
};

type Input = Partial<Omit<Config, "budget" | "without">> & { budget: Partial<Budget> };

const configOf = (input: Input, without: ReadonlyArray<Guard>): Config => ({
  saves: ["Ann", "Bo"],
  hasRemoval: false,
  hasFollower: false,
  oldReads: "nobody",
  ...input,
  budget: { ...quiet, ...input.budget },
  without: new Set(without),
});

const holds = (
  name: string,
  input: Input,
  [states, steps]: readonly [states: number, steps: number],
  { isWide = false, without = [] }: { isWide?: boolean; without?: ReadonlyArray<Guard> } = {},
): Case =>
  caseOf({
    name,
    model: logsModel(configOf(input, without)),
    guarded: logsModel(configOf(input, [])),
    expected: { tag: "holds", states, steps },
    without,
    isWide,
  });

const breaks = (name: string, input: Input, without: ReadonlyArray<Guard>): Case =>
  caseOf({
    name,
    model: logsModel(configOf(input, without)),
    guarded: logsModel(configOf(input, [])),
    expected: storyOf(logsStories, name),
    without,
  });

const wide = { isWide: true };

const removal: Input = {
  saves: ["Ann"],
  hasRemoval: true,
  budget: { crash: 1, takeover: 2, lostAnswer: 1, copy: 1, giveUp: 1 },
};

const turnedDown: Input = {
  saves: ["Ann"],
  hasRemoval: true,
  budget: { crash: 1, takeover: 1, copy: 1, failure: 2, giveUp: 1 },
};

const restore: Input = { budget: { takeover: 1, lostAnswer: 1, oldCopy: 1, restore: 1 } };

const oldCopy: Input = {
  saves: ["Ann"],
  hasRemoval: true,
  oldReads: "owners",
  budget: { crash: 1, takeover: 1, lostAnswer: 1, oldCopy: 1 },
};

const longArtifact: Input = {
  hasRemoval: true,
  oldReads: "owners",
  budget: { takeover: 1, lostAnswer: 1, oldCopy: 1 },
};

const restoreAndClaim: Input = {
  saves: ["Ann"],
  budget: { crash: 1, oldCopy: 1, restore: 1 },
};

const splitRead: Input = {
  saves: ["Ann"],
  hasRemoval: true,
  budget: { crash: 1, takeover: 2, lostAnswer: 1, oldCopy: 1, restore: 1 },
};

const follower: Input = {
  hasFollower: true,
  oldReads: "follower",
  budget: { oldCopy: 1, restore: 1 },
};

const restoredTwice: Input = {
  saves: ["Ann"],
  hasFollower: true,
  oldReads: "follower",
  budget: { oldCopy: 1, restore: 2 },
};

const allGuards: ReadonlyArray<Case> = [
  holds("a removal while a save hangs", removal, [109_619, 358_180]),
  holds(
    "a removal while somebody else saves",
    { hasRemoval: true, budget: { crash: 1, takeover: 1, lostAnswer: 1, giveUp: 1 } },
    [151_392, 628_556],
  ),
  holds("a removal that the database turns down", turnedDown, [33_605, 93_859]),
  holds("a restore", restore, [16_006, 42_766]),
  holds("an owner reads an older copy", oldCopy, [21_931, 64_602]),
  holds("an owner reads a long artifact in parts", longArtifact, [43_572, 175_325]),
  holds(
    "an owner reads an older copy with an older history",
    {
      saves: ["Ann"],
      hasRemoval: true,
      oldReads: "owners",
      budget: { crash: 1, takeover: 1, giveUp: 1, oldCopy: 1, restore: 1 },
    },
    [70_673, 193_736],
  ),
  holds("a follower, an older copy and a restore", follower, [770, 1505]),
  holds("a follower, an older copy and two restores", restoredTwice, [247, 442]),
  holds(
    "a follower, two older copies, two restores and a crash",
    { ...restoredTwice, saves: ["Ann", "Bo"], budget: { oldCopy: 2, restore: 2, crash: 1 } },
    [151_504, 429_465],
  ),
  holds(
    "a follower, two older copies and three restores",
    { ...restoredTwice, saves: ["Ann", "Bo"], budget: { oldCopy: 2, restore: 3 } },
    [62_556, 173_434],
  ),
  holds(
    "a removal, a restore and an older copy",
    {
      hasRemoval: true,
      oldReads: "owners",
      budget: { crash: 1, takeover: 1, lostAnswer: 1, oldCopy: 1, restore: 1 },
    },
    [1_220_885, 4_937_828],
    wide,
  ),
  holds(
    "a removal and two of each fault",
    { hasRemoval: true, budget: { crash: 2, takeover: 2, lostAnswer: 2, copy: 1, giveUp: 1 } },
    [8_627_467, 47_440_856],
    wide,
  ),
  holds(
    "a follower, a removal and a takeover",
    {
      ...follower,
      hasRemoval: true,
      budget: { crash: 1, takeover: 1, lostAnswer: 1, oldCopy: 1, restore: 1 },
    },
    [3_756_676, 16_975_527],
    wide,
  ),
];

const notNeeded: ReadonlyArray<Case> = [
  holds("an owner does not look at the head", oldCopy, [21_931, 64_602], {
    without: ["an owner reads again when a read has a lower head"],
  }),
];

const withoutGuards: ReadonlyArray<Case> = [
  breaks("an artifact has no fence", removal, ["every log checks the fence of the canvas"]),
  breaks("the fence is read before the lock", removal, ["the fence is checked under the lock"]),
  breaks("a new fence on an old decision", removal, ["a new fence never goes on an old decision"]),
  breaks("a new fence on an old removal", removal, ["a new fence never goes on an old removal"]),
  breaks(
    "a save from before a restore comes again",
    { saves: ["Ann"], budget: { oldCopy: 1, restore: 1 } },
    ["a save from before a restore is not decided again"],
  ),
  breaks(
    "what was removed before a restore goes on after it",
    { saves: ["Ann"], hasRemoval: true, budget: { crash: 1, oldCopy: 1, restore: 1 } },
    ["a pass or a run from before a restore does not count"],
  ),
  breaks("the door stays open", removal, ["a removal closes the door first"]),
  breaks("a removal does not wait", removal, ["a removal waits for the open batch of every log"]),
  breaks("a removal that the database turns down is dropped", turnedDown, [
    "a removal that the database turns down is sent again",
  ]),
  breaks("a save that comes again is new", removal, [
    "a server looks for a save before it decides",
  ]),
  breaks("an artifact has no history", restore, ["every log checks the history of the canvas"]),
  breaks("a save from before a restore arrives for the first time", restore, [
    "a save from before a restore is not decided again",
  ]),
  breaks("an owner trusts every copy", oldCopy, [
    "an owner reads again when a read has a lower head",
    "an owner reads again when a read has a lower fence",
    "an owner steps down when a read has a higher fence",
  ]),
  breaks("an owner looks only at the head", oldCopy, [
    "an owner reads again when a read has a lower fence",
    "an owner steps down when a read has a higher fence",
  ]),
  breaks("an owner takes a lower fence", oldCopy, [
    "an owner reads again when a read has a lower fence",
  ]),
  breaks("an owner takes a higher fence", oldCopy, [
    "an owner steps down when a read has a higher fence",
  ]),
  breaks("a read does not check the history", follower, ["a read checks the history"]),
  breaks("a read checks the fence before the history", restoreAndClaim, [
    "a read checks the history before the fence",
  ]),
  breaks("an owner checks only the first part of a read", longArtifact, [
    "every part of a read is checked",
  ]),
  breaks("a follower checks only the first part of a read", follower, [
    "every part of a read is checked",
  ]),
  breaks("a server takes the first part for the whole", longArtifact, [
    "a server reads on until the head",
  ]),
  breaks("an owner's read is two snapshots", splitRead, ["a read is one snapshot"]),
  breaks("a read is two snapshots", follower, ["a read is one snapshot"]),
  breaks("a follower goes back to a lower head", follower, [
    "a follower keeps its position when a head is lower",
  ]),
  breaks("an older copy tells of a restore", follower, [
    "a follower believes in a restore only when it knows its own history",
  ]),
  breaks("a backup comes back twice and forgets a history", restoredTwice, [
    "a restore keeps the histories of the database that it replaces",
  ]),
];

export const logsCases: ReadonlyArray<Case> = [...allGuards, ...notNeeded, ...withoutGuards];
