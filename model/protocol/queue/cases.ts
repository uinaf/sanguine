import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { queueModel } from "./model.ts";
import type { Budget, Config, Given, Guard, QueuePromise } from "./state.ts";
import { queueStories } from "./stories.ts";

type Setting = Partial<Omit<Config, "budget" | "without">> & { readonly faults?: Partial<Budget> };

const quiet: Budget = {
  ...{ drop: 0, jump: 0, copy: 0, pass: 0, behind: 0, restore: 0 },
  ...{ forget: 0, cancel: 0, others: 0, older: 0 },
};

const configOf = ({ faults, ...setting }: Setting, without: ReadonlyArray<Guard>): Config => ({
  ...{ own: [], tab: [], later: [] },
  ...{ closes: "before", hasRoom: true, isOurs: true },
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
  const model = queueModel(configOf(setting, []));

  return caseOf({
    name,
    model,
    guarded: model,
    expected: { tag: "holds", states, steps },
    isWide,
  });
};

const stillHolds = (
  name: string,
  setting: Setting,
  without: ReadonlyArray<Guard>,
  watched: ReadonlyArray<QueuePromise>,
  [states, steps]: readonly [states: number, steps: number],
): Case =>
  caseOf({
    name,
    model: queueModel(configOf(setting, without), watched),
    guarded: queueModel(configOf(setting, [])),
    expected: { tag: "holds", states, steps },
    without,
  });

const breaks = (
  name: string,
  setting: Setting,
  guard: Guard,
  watched: ReadonlyArray<QueuePromise> | null = null,
): Case =>
  caseOf({
    name,
    model: queueModel(configOf(setting, [guard]), watched),
    watchedWhole: queueModel(configOf(setting, [guard])),
    guarded: queueModel(configOf(setting, [])),
    expected: storyOf(queueStories, name),
    without: [guard],
  });

const edit: Given = { name: "the older edit", kind: "older edit", state: "sent" };
const second: Given = { name: "the second older edit", kind: "older edit", state: "open" };
const oldUndo: Given = { name: "the older undo", kind: "older undo", state: "open", run: 1 };
const text: Given = { name: "a text", kind: "change" };
const move: Given = { name: "a move", kind: "change" };
const stop: Given = { name: "a Stop", kind: "Stop" };
const start: Given = { name: "a start", kind: "start" };
const undo: Given = { name: "an undo", kind: "undo" };
const newUndo: Given = { name: "a new undo", kind: "undo" };
const sameUndo: Given = { name: "a new undo of the same run", kind: "undo", run: 1 };
const sentUndo: Given = { ...undo, state: "sent" };

const late: ReadonlyArray<QueuePromise> = [
  "an older edit lands behind a request that came after it",
];

const queued: Setting = { own: [edit, undo], faults: { copy: 1, drop: 1 } };
const reversed: Setting = { own: [undo, start, oldUndo], faults: { forget: 1, restore: 1 } };
const asked: Setting = { own: [edit], later: [text, newUndo], faults: { copy: 1, drop: 1 } };
const passed: Setting = { own: [edit, move], later: [newUndo], faults: { copy: 1, pass: 1 } };
const inTab: Setting = { tab: [oldUndo], own: [undo], later: [text], faults: { copy: 1, drop: 1 } };

const closesLater: Setting = {
  ...inTab,
  tab: [edit],
  closes: "later",
};

const restored: Setting = {
  own: [oldUndo, undo],
  later: [newUndo],
  faults: { copy: 1, restore: 1, others: 2 },
};

const away: Setting = { own: [edit, undo], faults: { copy: 1, jump: 1 } };

const unknownThenRestored: Setting = {
  own: [edit],
  later: [text],
  faults: { copy: 1, pass: 1, restore: 1 },
};

export const queueCases: ReadonlyArray<Case> = [
  holds(
    "an older undo after two requests holds both until a drop or restore",
    reversed,
    [119, 348],
  ),
  holds(
    "a second tab closes after the first tab's undo has gone out",
    { own: [undo], tab: [oldUndo], closes: "later", faults: { drop: 1, forget: 1 } },
    [299, 628],
  ),
  holds(
    "the page restarts after saved and catches up from a snapshot",
    { own: [oldUndo, undo], faults: { copy: 1, drop: 1, jump: 1 } },
    [242, 594],
  ),
  holds("an undo waits behind an older edit", queued, [107, 227]),
  holds("the person asks for an undo later", asked, [2215, 6575]),
  holds(
    "a change and a Stop beside it",
    { own: [edit, text, start, stop], later: [move], faults: { copy: 1 } },
    [54_254, 144_611],
  ),
  holds(
    "two older edits, and one is settled first",
    { own: [edit, second, undo], faults: { copy: 2, forget: 1 } },
    [2398, 6896],
  ),
  holds("the start of the log passes the older edit", passed, [1650, 4723]),
  holds(
    "the server is behind the page",
    { ...queued, faults: { ...queued.faults, behind: 1 } },
    [193, 397],
  ),
  holds(
    "a drop, a cancel, and the entry afterwards",
    { own: [edit, undo, start], faults: { copy: 1, forget: 1, cancel: 1 } },
    [1237, 2858],
  ),
  holds(
    "an undo that was sent before the update",
    { own: [edit, sentUndo], faults: { copy: 1, drop: 1, forget: 1 } },
    [794, 2315],
  ),
  holds(
    "an edit that had its end before the update",
    { own: [{ ...edit, state: "ended" }, undo], faults: { copy: 1, drop: 1 } },
    [85, 153],
  ),
  holds("an older undo of a closed tab", inTab, [1317, 2899]),
  holds("the other tab closes while an undo is on its way", closesLater, [18_656, 46_343]),
  holds(
    "a closed tab with too much work",
    { ...inTab, tab: [edit, move, oldUndo], hasRoom: false },
    [4155, 11_536],
  ),
  holds(
    "a closed tab of somebody else",
    { ...inTab, tab: [oldUndo, start], isOurs: false },
    [1569, 3376],
  ),
  holds(
    "a new undo of the same run",
    { own: [oldUndo], later: [sameUndo], faults: { copy: 1, drop: 1, forget: 1, others: 1 } },
    [535, 1537],
  ),
  holds("a restore while an undo waits", restored, [1629, 3849]),
  holds(
    "an older page has the record for a while",
    { own: [oldUndo, undo, start], later: [newUndo], faults: { copy: 1, older: 1, drop: 1 } },
    [6686, 20_542],
  ),
  holds("a page that was away for a long time", away, [123, 245]),
  holds("`unknown`, a restore, and then the entry", unknownThenRestored, [6116, 16_476]),
  holds(
    "a restore, a deletion and a drop",
    {
      own: [edit, undo],
      later: [text, newUndo],
      faults: { copy: 1, restore: 1, pass: 1, drop: 1, forget: 1 },
    },
    [285_188, 1_100_403],
    true,
  ),
  holds(
    "everything about a closed tab",
    {
      ...closesLater,
      tab: [edit, oldUndo],
      faults: { copy: 2, drop: 1, restore: 1, others: 1, forget: 1 },
    },
    [7_456_831, 34_243_983],
    true,
  ),
  stillHolds(
    "an older page hears `unknown`, and still no older edit is sent",
    { own: [oldUndo, undo], later: [newUndo], faults: { copy: 1, older: 1, pass: 1, drop: 1 } },
    ["after the update no older page hears `unknown`"],
    ["a page sends an older edit", ...late],
    [15_927, 54_231],
  ),
  stillHolds(
    "after `unknown` the older edit never lands behind the undo",
    passed,
    ["`unknown` settles no older edit"],
    late,
    [1675, 4758],
  ),

  breaks("the page sends an older edit", queued, "the page never sends an older edit"),
  breaks(
    "an earlier undo escapes a later hold",
    reversed,
    "a hold also stops requests earlier in the queue",
  ),
  breaks(
    "an undo in the queue goes alone",
    queued,
    "a request that is in the queue waits behind an older edit",
    late,
  ),
  breaks(
    "a later undo passes the older edit",
    asked,
    "a request that the person makes later waits too",
    late,
  ),
  breaks(
    "an undo is sent again too early",
    closesLater,
    "a request that was sent before waits too",
    late,
  ),
  breaks("'not in the log' counts as an end", queued, "'not in the log' settles nothing", late),
  breaks("`unknown` counts as an end", passed, "`unknown` settles no older edit"),
  breaks(
    "`place_above_head` counts as an end",
    { ...queued, faults: { copy: 1, behind: 1 } },
    "`place_above_head` settles nothing",
    late,
  ),
  breaks(
    "an undo goes before the page has the entry",
    queued,
    "'saved' holds until the entry is there",
  ),
  breaks(
    "the page waits for an entry that it already has",
    away,
    "'saved' ends the wait when the page has reached its position",
  ),
  breaks(
    "an ordinary `unknown` holds back an undo",
    { own: [move, undo], faults: { pass: 1 } },
    "`unknown` ends every other edit",
  ),
  breaks(
    "an entry comes after `unknown`, and nobody looks",
    unknownThenRestored,
    "an entry wins over an earlier answer",
  ),
  breaks("the page asks only once", away, "the page asks again on each connection"),
  breaks("a change waits too", { own: [edit, text] }, "a change does not wait"),
  breaks("a Stop waits too", { own: [edit, stop] }, "a Stop does not wait"),
  breaks(
    "an undo from before a restore goes",
    restored,
    "no request from before a restore goes by itself",
  ),
  breaks(
    "an undo goes before the look at the closed tabs",
    inTab,
    "the page looks at the closed tabs before its first request",
    late,
  ),
  breaks(
    "an older undo that was never sent holds nothing",
    inTab,
    "an older undo that was never sent holds too",
    late,
  ),
  breaks(
    "an older edit stays in a full tab",
    { ...inTab, tab: [edit], hasRoom: false },
    "an older edit that has no room holds too",
    late,
  ),
  breaks(
    "the page takes the undo of somebody else",
    { tab: [start], isOurs: false },
    "the page takes only what belongs to its person and its canvas",
  ),
  breaks(
    "a cancel takes the older edit with it",
    { own: [edit, undo], faults: { cancel: 1 } },
    "a cancel ends only the request",
  ),
  breaks(
    "an undo waits after a drop",
    { own: [edit, undo], faults: { forget: 1 } },
    "a drop lets go what waits behind it",
  ),
  breaks(
    "an undo of another run counts as proof",
    restored,
    "proof counts only for the same history",
    ["an older edit goes away, and nobody proved or dropped it"],
  ),
  breaks(
    "an older page writes 'not saved'",
    { own: [oldUndo], later: [newUndo], faults: { copy: 1, older: 1 } },
    "'not saved' without a mark is asked again",
    late,
  ),
  breaks(
    "an older page hears `unknown`",
    { own: [oldUndo], later: [newUndo], faults: { pass: 1, older: 1 } },
    "after the update no older page hears `unknown`",
  ),
];
