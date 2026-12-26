import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { filesModel } from "./model.ts";
import type { Config, Guard } from "./state.ts";
import { filesStories } from "./stories.ts";

type Input = Partial<Omit<Config, "has" | "without">> & Partial<Config["has"]>;

const configOf = (input: Input, without: ReadonlyArray<Guard> = []): Config => {
  const { entries = 3, files = 2 } = input;
  const { start = false, back = false, backup = false, reader = false } = input;

  return { entries, files, has: { start, back, backup, reader }, without: new Set(without) };
};

const holds = (
  name: string,
  input: Input,
  [states, steps]: readonly [states: number, steps: number],
  { isWide = false, without = [] }: { isWide?: boolean; without?: ReadonlyArray<Guard> } = {},
): Case =>
  caseOf({
    name,
    model: filesModel(configOf(input, without)),
    guarded: filesModel(configOf(input)),
    expected: { tag: "holds", states, steps },
    without,
    isWide,
  });

const breaks = (name: string, input: Input, guard: Guard): Case =>
  caseOf({
    name,
    model: filesModel(configOf(input, [guard])),
    guarded: filesModel(configOf(input)),
    expected: storyOf(filesStories, name),
    without: [guard],
  });

const wide = { isWide: true };
const reader: Input = { reader: true };
const start: Input = { start: true };
const back: Input = { back: true };
const backup: Input = { backup: true };
const everything: Input = { ...reader, ...start, ...back, ...backup };

const allGuards: ReadonlyArray<Case> = [
  holds("entries move to files", reader, [14_628, 67_209]),
  holds(
    "three files and four entries",
    { ...reader, entries: 4, files: 3 },
    [871_374, 4_920_183],
    wide,
  ),
  holds("the start of the log moves", { ...reader, ...start }, [50_276, 228_347]),
  holds(
    "the start moves, with three files",
    { ...reader, ...start, entries: 4, files: 3 },
    [4_034_282, 21_992_411],
    wide,
  ),
  holds("the operator goes back", back, [30_976, 134_996]),
  holds(
    "the operator goes back, and somebody reads",
    { ...reader, ...back },
    [246_118, 1_244_360],
    wide,
  ),
  holds("a backup comes back", { ...backup, ...start }, [155_209, 711_477]),
  holds(
    "a backup comes back, and somebody reads",
    { ...reader, ...backup },
    [392_464, 2_069_665],
    wide,
  ),
  holds("everything", everything, [4_158_812, 22_587_753], wide),
];

const notNeeded: ReadonlyArray<Case> = [
  holds("an old instance reads for others", { ...reader, ...start }, [50_276, 232_479], {
    without: ["who reads for others is current"],
  }),
  holds("an old instance reads for others, with everything", everything, [4_158_812, 22_805_487], {
    isWide: true,
    without: ["who reads for others is current"],
  }),
];

const withoutGuards: ReadonlyArray<Case> = [
  breaks(
    "a file on the list that never arrived",
    {},
    "the list names a file only when the store has it",
  ),
  breaks(
    "entries go before the list has the file",
    {},
    "the list names a file before its entries go",
  ),
  breaks(
    "entries go by what the object remembers",
    back,
    "an entry goes only when the list in the storage has it",
  ),
  breaks("a file from before the restore", back, "the step that names a file compares the history"),
  breaks("a name that is used twice", {}, "a file name is never used twice"),
  breaks("a file goes while its move is open", {}, "a file stays while its move is open"),
  breaks(
    "a file goes, and an older backup names it",
    { ...start, ...backup },
    "a file stays while a backup can name it",
  ),
  breaks("an old instance clears away", {}, "who deletes a file checks after the look"),
  breaks("the list stays when the operator goes back", back, "going back shortens the list"),
  breaks(
    "a backup comes back with its old history",
    { ...reader, ...backup },
    "a restore and its new history are one step",
  ),
  breaks("a missing file is a hole", { ...reader, ...start }, "a missing file is asked for again"),
  breaks(
    "a look at the list, and then at the entries",
    reader,
    "a read takes the list and the entries from one moment",
  ),
];

export const filesCases: ReadonlyArray<Case> = [...allGuards, ...notNeeded, ...withoutGuards];
