import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { removalModel } from "./model.ts";
import type { Config, Guard, RemovalPromise } from "./state.ts";
import { removalStories } from "./stories.ts";

type Input = Partial<Omit<Config, "has" | "without">> & Partial<Config["has"]>;

const configOf = (input: Input, without: ReadonlyArray<Guard> = []): Config => {
  const { servers = 1, endsRuns = true, trap = "none", isUnreadable = false } = input;
  const { edit = false, agent = false } = input;

  return { servers, endsRuns, trap, isUnreadable, has: { edit, agent }, without: new Set(without) };
};

type Shown = {
  readonly isWide?: boolean;
  readonly without?: ReadonlyArray<Guard>;
  readonly watched?: ReadonlyArray<RemovalPromise>;
};

const holds = (
  name: string,
  input: Input,
  [states, steps]: readonly [states: number, steps: number],
  { isWide = false, without = [], watched }: Shown = {},
): Case =>
  caseOf({
    name,
    model: removalModel(configOf(input, without), watched),
    guarded: removalModel(configOf(input)),
    expected: { tag: "holds", states, steps },
    without,
    isWide,
  });

const breaks = (
  name: string,
  input: Input,
  without: ReadonlyArray<Guard>,
  watched: ReadonlyArray<RemovalPromise> | null = null,
): Case => {
  const config = configOf(input, without);

  return caseOf({
    name,
    model: removalModel(config, watched),
    watchedWhole: removalModel(config),
    guarded: removalModel(configOf(input)),
    expected: storyOf(removalStories, name),
    without,
  });
};

const edit: Input = { edit: true };
const agent: Input = { agent: true };
const both: Input = { ...edit, ...agent };
const fewer: Input = { ...agent, endsRuns: false };
const two: Input = { servers: 2 };
const trap: Input = { trap: "a change of Ann" };
const removalTraps: Input = { trap: "the removal" };
const unreadable: Input = { ...removalTraps, isUnreadable: true };

const allGuards: ReadonlyArray<Case> = [
  holds("a removal and an open edit", edit, [585, 2437]),
  holds("a removal and an agent", agent, [403, 1829]),
  holds("fewer permissions and an agent", fewer, [499, 2267]),
  holds(
    "fewer permissions while the canvas can only be read",
    { ...fewer, ...trap },
    [5013, 25_115],
  ),
  holds("two servers, a removal and an open edit", { ...two, ...edit }, [7101, 51_267]),
  holds("two servers, a removal and an agent", { ...two, ...agent }, [7500, 57_520]),
  holds(
    "two servers, a removal, an open edit and an agent",
    { ...two, ...both },
    [74_775, 601_675],
  ),
  holds("an entry that traps", trap, [739, 3264]),
  holds("an entry that traps, and an open edit", { ...trap, ...edit }, [6494, 30_359]),
  holds("an entry that traps, and an agent", { ...trap, ...agent }, [4301, 21_445]),
  holds("a removal that traps", removalTraps, [157, 660]),
  holds("an entry that nobody can read", { ...trap, isUnreadable: true }, [671, 2912]),
  holds("a removal that nobody can read", unreadable, [175, 726]),
  holds("two servers and an entry that traps", { ...two, ...trap }, [11_945, 87_064]),
  holds(
    "two servers, an entry that traps and an open edit",
    { ...two, ...trap, ...edit },
    [118_879, 908_551],
  ),
  holds(
    "two servers, an entry that traps, an open edit and an agent",
    { ...two, ...trap, ...both },
    [1_288_332, 10_800_061],
    { isWide: true },
  ),
];

const together = "an agent is checked together with its person";
const success = "a removal that nobody can store is not a success";
const core = "the core stores nothing under a pass that is over";
const saved: ReadonlyArray<RemovalPromise> = ["an edit is stored under a pass that is over"];

const notNeeded: ReadonlyArray<Case> = [
  holds("the core stops an edit that the door let through", fewer, [566, 2614], {
    without: [together],
    watched: saved,
  }),
];

const withoutGuards: ReadonlyArray<Case> = [
  breaks("a connection ends without the truth", edit, [
    "a removed person hears the truth before the connection ends",
  ]),
  breaks("a crash, and then no answer under the old pass", edit, [
    "a question under an old pass is answered",
  ]),
  breaks("a removal refuses the open edit", edit, ["no edit is refused because of a removal"]),
  breaks("a removal returns while an older server still sends", { ...two, ...edit }, [
    "a removal waits until an older server is quiet",
  ]),
  breaks("an agent of a removed person stays", agent, [together]),
  breaks("an agent saves after the removal", fewer, [together, core], saved),
  breaks("the end of the run is an entry of its own", agent, [
    "a removal ends the runs in the same entry",
  ]),
  breaks("fewer permissions end the run", fewer, ["fewer permissions end no run"]),
  breaks("a read-only room treats fewer permissions as removal", { ...fewer, ...trap }, [
    "fewer permissions leave a read-only connection alone",
  ]),
  breaks("a removal after an entry that traps is not seen", trap, [
    "the room reads on after an entry that traps",
  ]),
  breaks("a removal that traps is not seen", removalTraps, ["the entry that traps counts too"]),
  breaks("a removal that nobody can read is not feared", unreadable, [
    "an entry that nobody can read lets nobody in",
  ]),
  breaks("a new pass takes the head of the core", trap, [
    "a new pass takes the head of the journal",
  ]),
  breaks("a person stays connected while nobody can store the removal", trap, [
    "a removal that nobody can store shuts the person out at once",
  ]),
  breaks("a removal returns, and nobody has stored it", trap, [success]),
  breaks(
    '"not removed yet" is answered as "removed"',
    trap,
    [success],
    ["somebody hears something with an older pass after the removal returned"],
  ),
  breaks("a room that opens again forgets who is out", trap, [
    "a room that opens again does not forget who is out",
  ]),
  breaks("the position decides who is out", trap, [
    "a new pass does not let in somebody who is out",
  ]),
  breaks("a stored removal does not end the time outside", trap, [
    "a stored removal ends the time outside",
  ]),
  breaks("the time outside has no end", trap, ["the time outside ends with the old passes"]),
];

export const removalCases: ReadonlyArray<Case> = [...allGuards, ...notNeeded, ...withoutGuards];
