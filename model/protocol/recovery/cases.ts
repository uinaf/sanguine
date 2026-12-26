import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { recoveryModel } from "./model.ts";
import type { Config, Guard, RecoveryPromise } from "./state.ts";
import { recoveryStories } from "./stories.ts";

type Input = Partial<Omit<Config, "has" | "without">> & Partial<Config["has"]>;

const configOf = (input: Input, without: ReadonlyArray<Guard> = []): Config => {
  const { attempts = 1, sends = 1, edits = 2, old = false, later = false } = input;

  return { attempts, sends, edits, has: { old, later }, without: new Set(without) };
};

type Shown = {
  readonly isWide?: boolean;
  readonly without?: ReadonlyArray<Guard>;
  readonly watched?: ReadonlyArray<RecoveryPromise>;
};

const holds = (
  name: string,
  input: Input,
  [states, steps]: readonly [states: number, steps: number],
  { isWide = false, without = [], watched }: Shown = {},
): Case =>
  caseOf({
    name,
    model: recoveryModel(configOf(input, without), watched),
    guarded: recoveryModel(configOf(input)),
    expected: { tag: "holds", states, steps },
    without,
    isWide,
  });

const breaks = (
  name: string,
  input: Input,
  without: ReadonlyArray<Guard>,
  watched: ReadonlyArray<RecoveryPromise> | null = null,
): Case => {
  const config = configOf(input, without);

  return caseOf({
    name,
    model: recoveryModel(config, watched),
    watchedWhole: recoveryModel(config),
    guarded: recoveryModel(configOf(input)),
    expected: storyOf(recoveryStories, name),
    without,
  });
};

const old: Input = { old: true };
const twice: Input = { attempts: 2 };
const later: Input = { ...twice, later: true };

const before = "an old instance stores nothing before the first write of the new one";
const after = "an old instance stores nothing after the first write of the new one";

const allGuards: ReadonlyArray<Case> = [
  holds("one restore", { ...old, sends: 2 }, [8185, 27_341]),
  holds("two restores", { ...later, ...old }, [252_922, 886_883]),
  holds(
    "two restores, and a note that is sent twice",
    { ...later, sends: 2 },
    [399_522, 1_120_478],
  ),
  holds("everything", { ...later, ...old, sends: 2 }, [4_038_140, 15_321_253], { isWide: true }),
  holds("three edits", { ...later, ...old, edits: 3 }, [631_258, 2_219_631], { isWide: true }),
];

const enough: ReadonlyArray<Case> = [
  holds(
    "an old instance saves neither behind lost entries nor in the new history",
    old,
    [5221, 17_829],
    {
      without: [before, after],
      watched: [
        "an edit is stored behind entries that it does not know",
        "an edit from before the restore is stored after it",
      ],
    },
  ),
];

const withoutGuards: ReadonlyArray<Case> = [
  breaks("the canvas goes back before the note is stored", {}, [
    "the note is stored before the recovery is asked for",
  ]),
  breaks("a canvas opens without the note", {}, ["the canvas is closed until it knows the note"]),
  breaks("a stop in the middle of taking a note", {}, ["taking a note is one step"]),
  breaks("each start takes the same note", {}, ["the canvas keeps which note it took"]),
  breaks("a late note takes the place of a newer one", { ...later, sends: 2 }, [
    "the count of the notes only grows",
  ]),
  breaks("a history id that only the lost canvas knew", twice, ["the note keeps every history id"]),
  breaks("the note knows only the newest attempt", twice, ["the note keeps every attempt"]),
  breaks("nobody can tell that the canvas did not go back", {}, [
    "a mark in the canvas goes away with the recovery",
  ]),
  breaks("a point with the mark of an earlier attempt", later, ["the mark names the attempt"]),
  breaks("an edit is saved while the canvas goes back", {}, [
    "the canvas takes no edits from the mark on",
  ]),
  breaks("a recovery that comes one start later", {}, [
    "a recovery comes at the next start or never",
  ]),
  breaks(
    "an old instance saves before the note is taken",
    old,
    [before],
    ["the canvas goes further than the operator asked"],
  ),
  breaks(
    "an old instance asks before the canvas opens",
    old,
    [before],
    ["the canvas goes back when nobody waits for it"],
  ),
  breaks(
    "an old instance asks after the canvas is open",
    old,
    [after],
    ["the canvas goes back when nobody waits for it"],
  ),
  breaks(
    "an old instance asks for its own point",
    { ...later, ...old },
    [after],
    ["the canvas goes back to another point than the operator asked"],
  ),
  breaks(
    "an old instance saves, and then the canvas goes back",
    old,
    [before],
    ["an edit that was saved during the restore goes away"],
  ),
  breaks(
    "an old instance saves behind entries that are gone",
    old,
    [before, "a commit compares the head"],
    ["an edit is stored behind entries that it does not know"],
  ),
  breaks(
    "an old instance saves in the new history",
    old,
    [after, "a commit compares the history"],
    ["an edit from before the restore is stored after it"],
  ),
];

export const recoveryCases: ReadonlyArray<Case> = [...allGuards, ...enough, ...withoutGuards];
