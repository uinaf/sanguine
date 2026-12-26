import { misfitNames } from "./damage-parts.ts";
import { RunEnd } from "./messages.ts";
import type { Author } from "./messages.ts";
import { onlyTo, under } from "./passes.ts";
import type { Right } from "./passes.ts";
import { mostClosedRuns } from "./runs.ts";
import { endsTurns } from "./run.ts";
import type { InputOp, Op } from "./run.ts";
import {
  ann,
  ben,
  decide,
  each,
  endAccess,
  filled,
  forget,
  make,
  preview,
  reloaded,
  remove,
  set,
  stored,
  Story,
  together,
  tooLarge,
  whole,
} from "./story.ts";
import { mostWork } from "./work.ts";

type Told = (story: Story) => ReadonlyArray<ReadonlyArray<Op> | Op>;

const told = (tell: Told): ReadonlyArray<Op> => tell(new Story()).flat();

const agent =
  (id: string, personId: string) =>
  (run: number): Author => ({ id, agent: { run, personId } });

const botOfAnn = agent("bot", "ann");
const botOfBen = agent("bot", "ben");
const catOfAnn = agent("cat", "ann");
const catOfBen = agent("cat", "ben");

const readEnds: ReadonlyArray<Op> = endsTurns.map((turn) => ({ tag: "ends", turn }));

const snapshot: ReadonlyArray<Op> = [
  { tag: "part", turn: "start" },
  { tag: "part", turn: "rest" },
  { tag: "check", by: "replay", wrong: { tag: "nothing" } },
  { tag: "open", misfit: "none", after: 0, landed: false },
];

const rights: ReadonlyArray<Right> = [
  "canView",
  "canComment",
  "canSuggest",
  "canEdit",
  "canApprove",
  "canExport",
  "canAdmin",
];

const withOnly = (...given: ReadonlyArray<Right>): ReadonlyArray<Op> =>
  told(({ edit, start, end, undo }) => {
    const pass = { can: onlyTo(...given) };

    return [
      each(edit(ann, make("card")), start(botOfAnn(2)), start(catOfBen(3)), start(catOfAnn(4))),
      each(edit(botOfAnn(2), set("card", "x")), undo(ann, 4)),
      each(
        under(edit(ben, set("card", "week")), pass),
        under(start(botOfBen(0)), pass),
        under(edit(catOfBen(3), set("card", "day")), pass),
        under(end(ben, 2, RunEnd.finished), pass),
        under(end(ben, 3, RunEnd.stopped), pass),
        under(end(ben, 3, RunEnd.stopped), pass),
        under(end(ben, 4), pass),
        under(end(ben, 1), pass),
        under(undo(ben, 2), pass),
        under(undo(ben, 4), pass),
      ),
      reloaded,
    ];
  });

const from = (passPosition: number) => ({ passPosition });

const lastStops = told(({ edit, start, end, undo }) => [
  each(edit(ann, make("card")), start(botOfAnn(2)), start(catOfBen(3))),
  each(end(ben, 3, RunEnd.stopped)),
  snapshot,
  each(
    under(start(catOfBen(0)), from(3)),
    under(start(catOfBen(0)), from(4)),
    under(start(catOfAnn(0)), from(3)),
    under(start(botOfBen(0)), from(3)),
    under(start(botOfAnn(0)), from(1)),
  ),
  each(end(ann, 2, RunEnd.finished), under(start(botOfAnn(0)), from(1))),
  each(end(ann, 5, RunEnd.failed), under(start(catOfBen(0)), from(4))),
  each(undo(ben, 2), under(start(botOfAnn(0)), from(1))),
  each(undo(ben, 8), under(start(botOfAnn(0)), from(14)), under(start(botOfAnn(0)), from(15))),
  snapshot,
  each(under(start(botOfAnn(0)), from(14)), under(start(botOfAnn(0)), from(15))),
  decide(end(ann, 6, RunEnd.stopped), under(start(catOfAnn(0)), from(17)), start(catOfAnn(0))),
  stored,
  reloaded,
  each(under(start(catOfAnn(0)), from(17)), under(start(catOfAnn(0)), from(18))),
]);

const otherNames = told(({ start, end }) => [
  each(start(agent("a", "bc")(1)), start(agent("ab", "c")(2)), start(agent("bc", "a")(3))),
  each(end(ann, 1, RunEnd.stopped)),
  each(
    under(start(agent("ab", "c")(0)), from(3)),
    under(start(agent("bc", "a")(0)), from(3)),
    under(start(agent("a", "bc")(0)), from(3)),
  ),
  snapshot,
]);

const access = told(({ edit, start, end, undo }) => {
  const old = edit(ben, set("card", "week", whole(9)));

  return [
    each(edit(ann, make("card")), start(botOfBen(2)), start(catOfBen(3)), start(botOfAnn(4))),
    each(edit(botOfBen(2), set("card", "x")), old),
    preview(edit(ann, set("card", "y"))),
    endAccess("ben"),
    endAccess("ben"),
    readEnds,
    stored,
    readEnds,
    snapshot,
    decide(edit(ann, set("card", "a")), under(edit(ben, set("card", "b")), from(6))),
    decide(under(old, from(6))),
    each(
      edit(ann, set("card", "a")),
      under(edit(ann, set("card", "a")), from(0)),
      under(edit(botOfBen(2), set("card", "b")), from(7)),
      under(old, from(7)),
      under(edit(ben, set("card", "b")), from(7)),
      undo(ann, 2),
      under(start(botOfBen(0)), from(7)),
      end(ann, 3),
    ),
    endAccess("ben", false),
    stored,
    decide(under(edit(botOfBen(12), set("card", "c")), from(12))),
    each(under(edit(botOfBen(12), set("card", "c")), from(13))),
    preview(edit(botOfBen(12), set("card", "c"))),
    readEnds,
    snapshot,
    reloaded,
    each(edit(botOfAnn(4), set("card", "d"))),
  ];
});

const load = (personId: string, more: Partial<Extract<InputOp, { tag: "load" }>> = {}): Op => ({
  tag: "load",
  proposals: [],
  damage: "none",
  afterOff: 0,
  ends: { personId, endsRuns: true },
  ...more,
});

const loadedAndDropped = told(({ edit, start }) => [
  each(edit(ann, make("card")), start(botOfBen(2))),
  endAccess("ben"),
  forget,
  each(edit(botOfBen(2), set("card", "x"))),
  endAccess("ben"),
  tooLarge,
  each(edit(botOfBen(2), set("card", "x"))),
  endAccess("ben"),
  { tag: "restart", landed: false, chunk: 0 },
  each(edit(botOfBen(2), set("card", "x"))),
  load("ben", { damage: "access_with_writer" }),
  load("ben", { damage: "unknown_field" }),
  each(edit(botOfBen(2), set("card", "y")), start(botOfBen(8))),
  load("ben"),
  endAccess("ben"),
  { tag: "restart", landed: true, chunk: 0 },
  readEnds,
  each(under(edit(ben, set("card", "z")), from(9))),
]);

const strangers = told(() => [
  ...["a\uff5e", "a\u{10000}", "A", "a", " a", "\u00e9", "e\u0301", "ab", "zoe", "\0"].flatMap(
    (id) => [endAccess(id), stored],
  ),
  readEnds,
  snapshot,
  readEnds,
  misfitNames
    .filter((name) => name.startsWith("end"))
    .map((misfit): Op => ({ tag: "check", by: "replay", wrong: { tag: "misfit", misfit } })),
]);

const manyRuns = told(({ edit, start, end, undo }) => {
  const count = mostClosedRuns + 3;

  return [
    each(edit(ann, make("card")), start(botOfAnn(2)), end(ann, 2)),
    together(...Array.from({ length: count }, (_, at) => start(botOfBen(4 + at)))),
    each(edit(botOfBen(5), set("card", "x")), edit(botOfBen(7), set("card", "y"))),
    endAccess("ben"),
    stored,
    each(...[2, 4, 5, 6, 7, 8].map((run) => undo(ann, run))),
    snapshot,
    each(start(botOfAnn(0)), undo(ann, 9)),
  ];
});

const forgottenStop = told(({ start, end }) => [
  each(start(botOfAnn(1)), end(ann, 1, RunEnd.stopped)),
  together(...Array.from({ length: mostClosedRuns }, (_, at) => start(botOfBen(3 + at)))),
  endAccess("ben"),
  stored,
  snapshot,
  each(under(start(botOfAnn(0)), from(1)), under(start(botOfAnn(0)), from(2))),
]);

const full = 262_144;
const fitting = Math.floor(mostWork / (1024 + 2 * full));
const names = Array.from({ length: fitting + 1 }, (_, at) => `c${at}`);

const aboveTheWork = told(({ edit }) => {
  const deletes = names.map((id) => edit(ann, remove(id)));
  const late = edit(ben, make("late"));

  return [
    each(...names.map((id) => edit(ann, filled(id, full)))),
    endAccess("ben"),
    stored,
    decide(...deletes, under(late, from(names.length))),
    decide(...deletes, under(late, from(names.length + 1))),
    stored,
    endAccess("ben"),
    stored,
    decide(),
    stored,
  ];
});

export const passCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "pass: nothing allowed": withOnly(),
  ...Object.fromEntries(rights.map((right) => [`pass: only ${right}`, withOnly(right)])),
  "pass: last Stops": lastStops,
  "pass: pairs whose names look alike": otherNames,
  "access: it ends, and a new pass counts": access,
  "access: lost, dropped and loaded": loadedAndDropped,
  "access: of people without a run": strangers,
  "access: more than 1,000 runs end at once": manyRuns,
  "access: only the last Stop of a run is left": forgottenStop,
  "access: an old pass behind the end of a group": aboveTheWork,
};
