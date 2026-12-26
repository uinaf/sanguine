import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { snapshotsModel } from "./model.ts";
import type { Budget, Config, Guard, Slip } from "./state.ts";
import { snapshotsStories } from "./stories.ts";

const quiet: Budget = {
  crash: 0,
  takeover: 0,
  lostAnswer: 0,
  damage: 0,
  wrong: 0,
  restore: 0,
  goBack: 0,
};

interface Setting {
  readonly faults?: Partial<Budget>;
  readonly edits?: number;
  readonly hasReader?: boolean;
  readonly mustEnd?: boolean;
  readonly isWide?: boolean;
  readonly ignores?: Slip;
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
  guard?: Guard,
): Case => {
  const { mustEnd = false, isWide = false } = setting;
  const config = configOf(setting);
  const without = guard ? [guard] : [];
  const model = snapshotsModel({ ...config, without: new Set(without) });

  return caseOf({
    name,
    model,
    guarded: guard ? snapshotsModel(config) : model,
    without,
    expected: { tag: "holds", states, steps },
    mustEnd,
    isWide,
  });
};

const breaks = (name: string, setting: Setting, guard: Guard): Case => {
  const config = configOf({ hasReader: false, ...setting });
  const { mustEnd = false, isWide = false, ignores } = setting;
  const watchedWhole = snapshotsModel({ ...config, without: new Set([guard]) });

  return caseOf({
    name,
    model: {
      ...watchedWhole,
      broken: (state) => watchedWhole.broken(state).filter((slip) => slip !== ignores),
    },
    watchedWhole,
    guarded: snapshotsModel(config),
    expected: storyOf(snapshotsStories, name),
    without: [guard],
    mustEnd,
    isWide,
  });
};

const damaged = { faults: { damage: 1, takeover: 1 } };
const bothDamaged = { faults: { damage: 2, takeover: 1 } };

export const snapshotsCases: ReadonlyArray<Case> = [
  holds("nothing goes wrong", {}, [343, 666]),
  holds("a crash", { faults: { crash: 1 } }, [2302, 5249]),
  holds("a takeover", { faults: { takeover: 1 } }, [7099, 21_501]),
  holds("a crash and a takeover", { faults: { crash: 1, takeover: 1 } }, [37_406, 123_910]),
  holds("a damaged snapshot and a takeover", damaged, [56_052, 192_970]),
  holds("two damaged snapshots and a takeover", bothDamaged, [204_525, 774_001]),
  holds(
    "four entries, two damaged snapshots and a crash",
    { faults: { damage: 2, crash: 1 }, edits: 4, hasReader: false },
    [86_080, 198_959],
  ),
  holds(
    "a lost answer, a crash and a takeover",
    { faults: { lostAnswer: 1, crash: 1, takeover: 1 } },
    [92_175, 341_202],
  ),
  holds("two wrong snapshots", { faults: { wrong: 2, crash: 1 } }, [18_203, 40_803]),
  holds(
    "a program that makes every snapshot wrong",
    { faults: { wrong: Infinity, takeover: 1 }, mustEnd: true },
    [97_913, 320_002],
  ),
  holds(
    "the canvas goes back while a wrong snapshot is checked",
    { faults: { goBack: 1, wrong: 1, crash: 1 }, hasReader: false },
    [230_802, 663_916],
  ),
  holds(
    "a damaged snapshot, a crash and a takeover",
    { faults: { damage: 1, crash: 1, takeover: 1 }, isWide: true },
    [310_110, 1_142_403],
  ),
  holds(
    "two damaged snapshots, a crash and a takeover",
    { faults: { damage: 2, crash: 1, takeover: 1 }, isWide: true },
    [1_156_045, 4_613_612],
  ),
  holds(
    "two wrong snapshots and one of each other fault",
    {
      faults: { wrong: 2, damage: 1, crash: 1, takeover: 1, lostAnswer: 1 },
      hasReader: false,
      isWide: true,
    },
    [2_599_485, 8_916_975],
  ),
  holds(
    "four entries, a damaged snapshot, a crash and a takeover",
    { faults: { damage: 1, crash: 1, takeover: 1 }, edits: 4, isWide: true },
    [4_090_618, 17_293_474],
  ),
  holds("a backup comes back", { faults: { restore: 1 } }, [73_989, 240_438]),
  holds("the canvas goes back", { faults: { goBack: 1 } }, [48_644, 158_381]),
  holds(
    "a backup comes back twice",
    { faults: { restore: 2 }, hasReader: false },
    [55_636, 163_382],
  ),
  holds(
    "the canvas goes back twice",
    { faults: { goBack: 2 }, hasReader: false },
    [80_969, 235_101],
  ),
  holds(
    "a backup comes back and a snapshot is damaged",
    { faults: { restore: 1, damage: 1 }, hasReader: false },
    [78_248, 217_707],
  ),
  holds(
    "the canvas goes back, a snapshot is damaged and a server crashes",
    { faults: { goBack: 1, damage: 1, crash: 1 }, hasReader: false },
    [306_869, 963_095],
  ),
  holds(
    "a backup comes back and the canvas goes back",
    { faults: { restore: 1, goBack: 1 }, hasReader: false, isWide: true },
    [516_284, 1_570_959],
  ),
  holds(
    "a backup comes back twice, with a wrong snapshot and a crash",
    { faults: { restore: 2, wrong: 1, crash: 1 }, hasReader: false, isWide: true },
    [2_615_106, 8_803_291],
  ),
  holds(
    "the canvas goes back twice, with two damaged snapshots and a crash",
    { faults: { goBack: 2, damage: 2, crash: 1 }, hasReader: false, isWide: true },
    [10_757_277, 41_482_188],
  ),
  holds(
    "a backup comes back, with a takeover and a lost answer",
    { faults: { restore: 1, takeover: 1, lostAnswer: 1 }, hasReader: false, isWide: true },
    [311_239, 1_005_387],
  ),
  breaks(
    "a start takes a snapshot that nobody checked",
    { faults: { wrong: 1, takeover: 1 } },
    "a start takes only a checked snapshot",
  ),
  breaks("a start takes a damaged snapshot", damaged, "a start passes over a damaged snapshot"),
  breaks(
    "a start needs a snapshot",
    { faults: { takeover: 1 } },
    "a start without a snapshot begins with entry 1",
  ),
  breaks(
    "a canvas opens without its first entries",
    bothDamaged,
    "a canvas that lacks its first entries does not open",
  ),
  breaks(
    "a wrong snapshot confirms another one",
    { faults: { wrong: 2, takeover: 1 }, ignores: "a right snapshot counts as wrong" },
    "a check starts from a checked snapshot",
  ),
  breaks(
    "a wrong snapshot is taken again and again",
    { faults: { wrong: Infinity }, mustEnd: true },
    "two wrong snapshots in a row are enough",
  ),
  breaks(
    "two damaged snapshots count as wrong",
    { faults: { damage: 2 } },
    "a damaged snapshot does not count as wrong",
  ),
  breaks(
    "entries are deleted up to the newer snapshot",
    damaged,
    "only entries below the older snapshot are deleted",
  ),
  breaks(
    "nobody looks at the snapshots before entries are deleted",
    bothDamaged,
    "both snapshots are looked at before anything is deleted",
  ),
  breaks(
    "a snapshot goes when one newer one is checked",
    damaged,
    "a snapshot goes only when two newer ones are checked",
  ),
  breaks(
    "an entry is deleted before the start of the log moves",
    { hasReader: true },
    "the start of the log moves before an entry is deleted",
  ),
  breaks(
    "a read takes what is left before the start of the log",
    { hasReader: true },
    "a read obeys the start of the log",
  ),
  breaks(
    "a read sees the start of the log first and the entries later",
    { hasReader: true },
    "a read sees the start of the log and the entries at one moment",
  ),
  breaks(
    "a reader goes on where the log starts now",
    { hasReader: true },
    "a reader hears where the log starts",
  ),
  breaks(
    "a snapshot goes while somebody reads it",
    { hasReader: true, edits: 5 },
    "a snapshot that goes while it is read is no damage",
  ),
  breaks(
    "a reader goes on from a damaged snapshot",
    { hasReader: true, faults: { damage: 1 } },
    "a reader passes over a damaged snapshot",
  ),
  breaks(
    "a late server drops one of the last two snapshots",
    { faults: { damage: 2, crash: 1, takeover: 1 }, edits: 4, isWide: true },
    "every step checks the fence",
  ),
  breaks(
    "a server from before a restore moves the start of the log",
    { faults: { restore: 1 } },
    "every step checks the history id",
  ),
  breaks(
    "a snapshot gets the name of one from before a restore",
    { faults: { restore: 1, wrong: 1, crash: 1 }, ignores: "a right snapshot counts as wrong" },
    "a name is never used twice",
  ),
  breaks(
    "a server deletes before a start that it remembers",
    { faults: { restore: 1 } },
    "a piece is deleted only before the start in the database",
  ),
  breaks(
    "a later snapshot stays when the canvas goes back",
    { faults: { goBack: 1 } },
    "going back takes away every later snapshot",
  ),
  breaks(
    "the canvas goes back too far",
    { faults: { goBack: 1 } },
    "nobody goes back to where the canvas cannot open",
  ),
  breaks(
    "a snapshot is published before its last part",
    { mustEnd: true },
    "a snapshot is published only when all its parts are there",
  ),
  breaks(
    "a check starts from a damaged snapshot",
    { faults: { damage: 1 } },
    "a check starts from a whole snapshot",
  ),
  breaks(
    "a check starts from a snapshot that the log has left behind",
    { faults: { damage: 2, crash: 1 }, edits: 4 },
    "a check starts from a snapshot that the log still follows",
  ),
  breaks(
    "a late verdict rejects a good snapshot",
    { faults: { goBack: 1, wrong: 1 } },
    "the verdict counts only for the snapshot with this name",
  ),
  breaks(
    "the verdict about a snapshot counts for a later one",
    { faults: { goBack: 1, wrong: 1, crash: 1 }, ignores: "a right snapshot counts as wrong" },
    "the verdict counts only for the snapshot with this name",
  ),
  holds(
    "a start takes an older snapshot",
    { faults: { crash: 1 }, hasReader: false },
    [629, 1015],
    "a start takes the newest usable snapshot",
  ),
  holds(
    "a start looks before the log",
    { faults: { damage: 2, crash: 1 }, edits: 4, hasReader: false },
    [86_080, 198_965],
    "a start takes no snapshot from before the start of the log",
  ),
  holds(
    "three snapshots can wait",
    { hasReader: false },
    [48_377, 103_587],
    "a snapshot waits for no other one",
  ),
  holds(
    "two snapshots can have the same position",
    { hasReader: false },
    [16_443, 30_328],
    "a snapshot is newer than the last checked one",
  ),
  holds(
    "a part can be written again after publication",
    { faults: { lostAnswer: 1, crash: 1, takeover: 1 }, hasReader: false },
    [23_851, 74_810],
    "a part is written only before the snapshot is stored",
  ),
  holds(
    "a check may use a newer snapshot",
    { hasReader: false },
    [94, 124],
    "a check starts from a snapshot that is not newer",
  ),
  holds(
    "the entry at the older snapshot can go",
    { hasReader: false },
    [139, 199],
    "the entry at the older snapshot stays",
  ),
  holds(
    "two whole snapshots suffice",
    { faults: { damage: 1 }, edits: 5, hasReader: false },
    [21_728, 49_979],
    "both snapshots are usable, and not only whole",
  ),
  holds(
    "a reader looks before the log",
    { faults: { goBack: 1, damage: 1 }, edits: 4, isWide: true },
    [7_030_261, 30_049_451],
    "a reader takes no snapshot from before the start of the log",
  ),
  holds(
    "a damaged snapshot can go before the next check",
    { faults: { damage: 2 }, hasReader: false },
    [1707, 3106],
    "a damaged snapshot stays when the next one cannot be checked",
  ),
];
