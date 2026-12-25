import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { snapshotsModel } from "./model.ts";
import type { Budget, Config, Guard } from "./state.ts";
import { snapshotsStories } from "./stories.ts";

const quiet: Budget = {
  crash: 0,
  takeover: 0,
  lostAnswer: 0,
  damage: 0,
  wrong: 0,
};

interface Setting {
  readonly faults?: Partial<Budget>;
  readonly edits?: number;
  readonly hasReader?: boolean;
  readonly mustEnd?: boolean;
  readonly isWide?: boolean;
  readonly without?: ReadonlyArray<Guard>;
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
  const { mustEnd = false, isWide = false, without = [] } = setting;
  const guarded = snapshotsModel(configOf(setting));

  return caseOf({
    name,
    model: snapshotsModel({ ...configOf(setting), without: new Set(without) }),
    guarded,
    expected: { tag: "holds", states, steps },
    without,
    mustEnd,
    isWide,
  });
};

const breaks = (name: string, setting: Setting, guard: Guard): Case => {
  const config = configOf({ hasReader: false, ...setting });
  const { mustEnd = false } = setting;

  return caseOf({
    name,
    model: snapshotsModel({ ...config, without: new Set([guard]) }),
    guarded: snapshotsModel(config),
    expected: storyOf(snapshotsStories, name),
    without: [guard],
    mustEnd,
  });
};

const damaged = { faults: { damage: 1, takeover: 1 } };
const bothDamaged = { faults: { damage: 2, takeover: 1 } };

export const snapshotsCases: ReadonlyArray<Case> = [
  holds("nothing goes wrong", {}, [343, 666]),
  holds("a crash", { faults: { crash: 1 } }, [2302, 5249]),
  holds("a takeover", { faults: { takeover: 1 } }, [7099, 21_501]),
  holds("a crash and a takeover", { faults: { crash: 1, takeover: 1 } }, [37_406, 123_910]),
  holds("a damaged snapshot and a takeover", damaged, [73_512, 247_475]),
  holds("two damaged snapshots and a takeover", bothDamaged, [373_690, 1_372_124]),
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
    "a late server goes on without the fence",
    { ...damaged, hasReader: false, without: ["every step checks the fence"] },
    [67_652, 191_306],
  ),
  holds(
    "a damaged snapshot, a crash and a takeover",
    { faults: { damage: 1, crash: 1, takeover: 1 }, isWide: true },
    [401_556, 1_455_703],
  ),
  holds(
    "two damaged snapshots, a crash and a takeover",
    { faults: { damage: 2, crash: 1, takeover: 1 }, isWide: true },
    [2_056_803, 8_032_483],
  ),
  holds(
    "two wrong snapshots and one of each other fault",
    {
      faults: { wrong: 2, damage: 1, crash: 1, takeover: 1, lostAnswer: 1 },
      hasReader: false,
      isWide: true,
    },
    [2_920_934, 9_921_254],
  ),
  holds(
    "four entries, a damaged snapshot, a crash and a takeover",
    { faults: { damage: 1, crash: 1, takeover: 1 }, edits: 4, isWide: true },
    [4_948_400, 20_717_256],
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
    { faults: { wrong: 2, takeover: 1 } },
    "a check starts from a checked snapshot",
  ),
  breaks(
    "a wrong snapshot is taken again and again",
    { faults: { wrong: Infinity }, mustEnd: true },
    "two wrong snapshots in a row are enough",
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
];
