import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { cutModel } from "./model.ts";
import type { Budget, Config, Guard } from "./state.ts";
import { cutStories } from "./stories.ts";

const quiet: Budget = {
  crash: 0,
  takeover: 0,
  lostAnswer: 0,
  damage: 0,
  halfCopy: 0,
  wrong: 0,
};

interface Setting {
  readonly faults?: Partial<Budget>;
  readonly edits?: number;
  readonly hasReader?: boolean;
  readonly mustEnd?: boolean;
  readonly isWide?: boolean;
}

const configOf = ({ faults = {}, edits = 3, hasReader = true }: Setting): Config => ({
  edits,
  hasReader,
  budget: { ...quiet, ...faults },
  without: new Set(),
});

const holds = (
  name: string,
  setting: Setting,
  [states, steps]: readonly [states: number, steps: number],
): Case => {
  const model = cutModel(configOf(setting));
  const { mustEnd = false, isWide = false } = setting;

  return caseOf({
    name,
    model,
    guarded: model,
    expected: { tag: "holds", states, steps },
    mustEnd,
    isWide,
  });
};

const breaks = (name: string, setting: Setting, guard: Guard): Case => {
  const config = configOf({ hasReader: false, ...setting });
  const { mustEnd = false } = setting;

  return caseOf({
    name,
    model: cutModel({ ...config, without: new Set([guard]) }),
    guarded: cutModel(config),
    expected: storyOf(cutStories, name),
    without: [guard],
    mustEnd,
  });
};

const damaged = { faults: { damage: 1, takeover: 1 } };
const bothDamaged = { faults: { damage: 2, takeover: 1 } };

export const cutCases: ReadonlyArray<Case> = [
  holds("nothing goes wrong", {}, [359, 688]),
  holds("a crash", { faults: { crash: 1 } }, [2700, 6093]),
  holds("a takeover", { faults: { takeover: 1 } }, [7982, 23_439]),
  holds("a crash and a takeover", { faults: { crash: 1, takeover: 1 } }, [47_431, 150_362]),
  holds("a damaged snapshot and a takeover", damaged, [78_441, 253_734]),
  holds("two damaged snapshots and a takeover", bothDamaged, [384_494, 1_341_114]),
  holds(
    "half a copy, a crash and a takeover",
    { faults: { halfCopy: 1, crash: 1, takeover: 1 } },
    [70_440, 221_419],
  ),
  holds(
    "a lost answer, a crash and a takeover",
    { faults: { lostAnswer: 1, crash: 1, takeover: 1 } },
    [120_772, 424_442],
  ),
  holds("two wrong snapshots", { faults: { wrong: 2, crash: 1 } }, [20_653, 45_927]),
  holds(
    "a program that makes every snapshot wrong",
    { faults: { wrong: Infinity, takeover: 1 }, mustEnd: true },
    [103_832, 331_172],
  ),
  holds(
    "a damaged snapshot, a crash and a takeover",
    { faults: { damage: 1, crash: 1, takeover: 1 }, isWide: true },
    [500_168, 1_743_498],
  ),
  holds(
    "two damaged snapshots, a crash and a takeover",
    { faults: { damage: 2, crash: 1, takeover: 1 }, isWide: true },
    [2_595_521, 9_721_767],
  ),
  holds(
    "two wrong snapshots and one of each other fault",
    {
      faults: { wrong: 2, damage: 1, crash: 1, takeover: 1, halfCopy: 1 },
      hasReader: false,
      isWide: true,
    },
    [2_164_074, 6_280_178],
  ),
  holds(
    "four entries, a damaged snapshot, a crash and a takeover",
    { faults: { damage: 1, crash: 1, takeover: 1 }, edits: 4, isWide: true },
    [18_172_936, 70_689_012],
  ),
  breaks(
    "a start takes a snapshot that nobody checked",
    { faults: { wrong: 1, takeover: 1 } },
    "a start takes only a checked snapshot",
  ),
  breaks("a start takes a damaged snapshot", damaged, "a start passes over a damaged snapshot"),
  breaks("a start reads only the hot log", bothDamaged, "a start reads the history too"),
  breaks(
    "a canvas opens without its first entries",
    bothDamaged,
    "a canvas that lacks its first entries does not open",
  ),
  breaks(
    "a wrong snapshot confirms another one",
    { faults: { wrong: 2, takeover: 1 } },
    "a check starts from a checked snapshot",
  ),
  breaks(
    "a wrong snapshot is taken again and again",
    { faults: { wrong: Infinity }, mustEnd: true },
    "two wrong snapshots in a row are enough",
  ),
  breaks(
    "the log is cut up to the newer snapshot",
    damaged,
    "the log is cut below the older snapshot",
  ),
  breaks(
    "nobody looks at the snapshots before the cut",
    bothDamaged,
    "both snapshots are looked at before the cut",
  ),
  breaks(
    "a snapshot goes when one newer one is checked",
    damaged,
    "a snapshot goes only when two newer ones are checked",
  ),
  breaks("the log is cut before the copy", {}, "the copy is published before the cut"),
  breaks(
    "nobody reads the copy back",
    { faults: { halfCopy: 1 } },
    "a copy is read back before it is published",
  ),
  breaks(
    "a copy has the name of its last entry",
    { faults: { halfCopy: 1, takeover: 1 } },
    "each copy has a new name",
  ),
  breaks(
    "a late server goes on with its snapshot",
    { faults: { damage: 1, takeover: 2 } },
    "every step checks the fence",
  ),
  breaks(
    "a read sees the ranges first and the hot log later",
    { hasReader: true },
    "a read sees the ranges and the hot log at one moment",
  ),
  breaks(
    "a copy is deleted before the reader opens it",
    { hasReader: true },
    "a copy that is gone is read again",
  ),
  breaks(
    "a reader goes on where the log starts now",
    { hasReader: true },
    "a reader hears where the log starts",
  ),
];
