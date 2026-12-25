import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { resendModel } from "./model.ts";
import type { ResendPromise } from "./model.ts";
import type { Budget, Config, Guard } from "./state.ts";
import { resendStories } from "./stories.ts";

const quiet: Budget = {
  crash: 0,
  takeover: 0,
  drop: 0,
  copyDevice: 0,
  sendAgain: 0,
  otherEdit: 0,
  forget: 0,
  oldCopy: 0,
  restore: 0,
  goBack: 0,
  cut: 0,
  failover: 0,
};

type Setting = Partial<Omit<Config, "budget" | "without">> & { readonly faults: Partial<Budget> };

const configOf = ({ faults, ...setting }: Setting, without: ReadonlyArray<Guard>): Config => ({
  edit: "sets a field",
  madeAt: 1,
  before: ["card"],
  others: [],
  ...{ canAskOldCopy: false, hasStandby: false },
  ...setting,
  budget: { ...quiet, ...faults },
  without: new Set(without),
});

const holds = (
  name: string,
  setting: Setting,
  [states, steps]: readonly [states: number, steps: number],
  isWide = false,
): Case => {
  const model = resendModel(configOf(setting, []));

  return caseOf({
    name,
    model,
    guarded: model,
    expected: { tag: "holds", states, steps },
    isWide,
  });
};

const known: ResendPromise = "a server learns only from `known` that the log has the edit";

interface Known {
  readonly isKnownPassed?: boolean;
  readonly mustEnd?: boolean;
}

const breaks = (
  name: string,
  setting: Setting,
  without: ReadonlyArray<Guard>,
  { isKnownPassed = false, mustEnd = false }: Known = {},
): Case => {
  const passed = isKnownPassed ? [known] : [];

  return caseOf({
    name,
    model: resendModel(configOf(setting, without), passed),
    guarded: resendModel(configOf(setting, [])),
    watchedWhole: resendModel(configOf(setting, without)),
    expected: storyOf(resendStories, name),
    without,
    mustEnd,
  });
};

const holdsByKnown = (
  name: string,
  setting: Setting,
  without: ReadonlyArray<Guard>,
  [states, steps]: readonly [states: number, steps: number],
): Case =>
  caseOf({
    name,
    model: resendModel(configOf(setting, without), [known]),
    guarded: resendModel(configOf(setting, [])),
    expected: { tag: "holds", states, steps },
    without,
    mustEnd: true,
  });

const copied: Setting = { faults: { drop: 1, copyDevice: 1 } };
const created: Setting = { ...copied, edit: "creates an object" };
const early = { before: [], madeAt: 0, others: ["card"] } satisfies Partial<Setting>;
const late: Setting = { ...early, faults: { drop: 1, copyDevice: 1, sendAgain: 1 } };

const floor: Setting = {
  ...early,
  faults: { drop: 1, copyDevice: 1, otherEdit: 1, sendAgain: 1 },
};

const forgotten: Setting = { ...early, faults: { drop: 1, otherEdit: 1, forget: 1 } };

const old: Setting = {
  canAskOldCopy: true,
  faults: { drop: 1, copyDevice: 1, oldCopy: 1, takeover: 1 },
};

const failover: Setting = {
  ...early,
  hasStandby: true,
  faults: { drop: 1, copyDevice: 1, sendAgain: 1, failover: 1 },
};

const oldHistory: Setting = { canAskOldCopy: true, faults: { drop: 1, oldCopy: 1, goBack: 1 } };
const deleted: Setting = { faults: { drop: 1, copyDevice: 1, cut: 2 } };
const falsePlace: Setting = { madeAt: 3, faults: { drop: 1, copyDevice: 1, cut: 2 } };

const back: Setting = {
  before: ["card", "note"],
  madeAt: 2,
  faults: { drop: 1, goBack: 1, cut: 2 },
};

const backTwice: Setting = {
  ...back,
  others: ["note"],
  faults: { drop: 1, goBack: 2, cut: 2 },
};

export const resendCases: ReadonlyArray<Case> = [
  holds("a page loses its connection, and its device is copied", copied, [286, 557]),
  holds("an edit that creates an object", created, [286, 557]),
  holds(
    "the new object is deleted, and the edit comes again",
    {
      ...created,
      others: ["delete"],
      faults: { drop: 1, copyDevice: 1, sendAgain: 1, crash: 1 },
    },
    [13_143, 28_838],
  ),
  holds("a refused edit is sent again", late, [4543, 8916]),
  holds("an edit below the oldest open one", floor, [15_628, 31_323]),
  holds(
    "a forgotten client",
    { ...early, faults: { drop: 1, otherEdit: 1, forget: 1, sendAgain: 1, crash: 1, takeover: 1 } },
    [158_448, 417_015],
  ),
  holds(
    "a crash and a takeover",
    { faults: { drop: 1, copyDevice: 1, crash: 1, takeover: 1 } },
    [30_857, 94_234],
  ),
  holds("a standby takes the place of the primary", failover, [7520, 14_602]),
  holds("a look-up reaches an older copy", old, [10_932, 33_734]),
  holds("a look-up reaches an older history", oldHistory, [1021, 1943]),
  holds("old entries are deleted", { ...deleted, others: ["note"] }, [8200, 23_157]),
  holds("the edit names a false place", falsePlace, [726, 1518]),
  holds("the canvas goes back twice", backTwice, [41_196, 102_692]),
  holds(
    "a backup comes back twice",
    { others: ["note"], faults: { drop: 1, oldCopy: 1, restore: 2, cut: 2 } },
    [108_866, 284_386],
  ),
  holds(
    "a forgotten client with a copied device",
    {
      ...early,
      faults: { drop: 1, copyDevice: 1, otherEdit: 1, forget: 1, sendAgain: 1, crash: 1 },
    },
    [1_923_248, 4_652_249],
    true,
  ),
  holds(
    "a copied device, two ways back and a deletion",
    { others: ["note"], faults: { drop: 1, copyDevice: 1, goBack: 2, cut: 2 } },
    [751_298, 2_157_269],
    true,
  ),
  holds(
    "a refused edit, an older copy, a restore and a takeover",
    {
      ...late,
      canAskOldCopy: true,
      faults: {
        drop: 1,
        copyDevice: 1,
        sendAgain: 1,
        oldCopy: 1,
        restore: 1,
        takeover: 1,
        cut: 1,
      },
    },
    [13_460_818, 44_376_364],
    true,
  ),
  holdsByKnown(
    "only the journal knows a stored edit",
    copied,
    ["a server looks into the log before it decides"],
    [576, 1035],
  ),
  holdsByKnown(
    "only the journal sees an edit twice in a group",
    copied,
    ["a group ends before the second copy of an edit"],
    [445, 882],
  ),

  breaks("no look into the log", created, ["a server looks into the log before it decides"]),
  breaks("no look into the log, and `known` tells it", copied, [
    "a server looks into the log before it decides",
  ]),
  breaks("neither the server nor the journal looks", copied, [
    "a server looks into the log before it decides",
    "the journal stores no edit that it has",
  ]),
  breaks(
    "the journal does not name the edit",
    copied,
    ["a server looks into the log before it decides", "the journal names the edits that it has"],
    { isKnownPassed: true },
  ),
  breaks(
    "a server decides the same group again",
    copied,
    [
      "a group ends before the second copy of an edit",
      "after `known` a server decides one edit at a time",
    ],
    { isKnownPassed: true, mustEnd: true },
  ),
  breaks("a group has the same new object twice", created, [
    "a group ends before the second copy of an edit",
  ]),
  breaks("a look-up trusts another history", oldHistory, ["a look-up checks the history"]),
  breaks("a look-up trusts a lower head", { ...old, edit: "creates an object" }, [
    "a look-up checks the head",
  ]),
  breaks("an edit counts as saved before a standby has it", failover, [
    "an edit above the known head waits for `stored`",
  ]),
  breaks("something is stored after the look-up", copied, [
    "nothing is stored between a look-up and the decision",
  ]),
  breaks("a remembered refusal goes first", late, ["the log goes before a remembered refusal"]),
  breaks("the oldest open edit goes first", floor, ["the log goes before the oldest open edit"]),
  breaks("a false place is taken", falsePlace, ["an edit made above the head is refused"]),
  breaks("an edit from the deleted part is decided", deleted, [
    "an edit that can be in the deleted part is not decided",
  ]),
  breaks("a found edit is called unknown", deleted, [
    "an edit that is found was saved, also before the start",
  ]),
  breaks("a restore does not count", back, ["the position of a restore counts"]),
  breaks("only the last restore counts", backTwice, ["every restore counts"]),
  breaks("an edit id goes too early", deleted, [
    "an edit id goes only after the start of the log has passed it",
  ]),
  breaks("an edit gets a new place", copied, ["an edit keeps its id on every try"]),
  breaks("an answer outranks an entry", late, ["an entry outranks an earlier answer"]),
  breaks("a page never asks again", late, ["a page asks again after each new connection"]),
  breaks("an old answer counts for a new number", late, [
    "an answer counts only for the newest number of the edit",
  ]),
  breaks("a message from an old connection counts", forgotten, [
    "a server ignores old connections",
  ]),
];
