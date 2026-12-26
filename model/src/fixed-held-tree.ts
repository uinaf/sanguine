import { maxCount, maxLevels } from "./messages.ts";
import type { Author, Change, Proposal } from "./messages.ts";
import { drag, make, move, remove, reorder } from "./placing.ts";
import type { InputOp, Op } from "./run.ts";
import { upTo } from "./seen.ts";
import {
  ann,
  ask,
  ben,
  bot,
  each,
  filled,
  forget,
  make as object,
  preview,
  reloaded,
  runsOf,
  set,
  stored,
  Story,
  tooLarge,
  whole,
} from "./story.ts";
import { sortedIds } from "./values.ts";

const cat = (run: number): Author => bot(run, "ben", "cat");

const told = (tell: (story: Story) => ReadonlyArray<ReadonlyArray<Op> | Op>): ReadonlyArray<Op> =>
  tell(new Story()).flat();

const held = (ids: ReadonlyArray<string>, ...proposals: ReadonlyArray<Proposal>): InputOp => ({
  tag: "decide",
  proposals,
  heldIds: sortedIds(ids),
});

const eachHeld = (
  ids: ReadonlyArray<string>,
  ...proposals: ReadonlyArray<Proposal>
): ReadonlyArray<Op> => proposals.flatMap((one) => [held(ids, one), stored]);

const x = (id: string, value = 1): Change => set(id, "x", whole(value));

const numbers = (from: number, to: number): ReadonlyArray<number> =>
  Array.from({ length: to - from + 1 }, (_, at) => from + at);

const deepest = maxLevels.canvasObject;

const chain = (levels: number): ReadonlyArray<Change> =>
  numbers(1, levels).map((level) => make(`c${level}`, level === 1 ? "" : `c${level - 1}`));

const small = [make("q"), make("r"), make("p", "q"), make("s", "q"), make("a", "p")];

const example = told(({ edit }) => [
  runsOf(bot(1, "ben")),
  each(edit(ann, ...small)),
  eachHeld(
    ["p"],
    edit(bot(1, "ben"), drag("p", "q", 1)),
    edit(bot(1, "ben"), drag("q", "", 1)),
    edit(bot(1, "ben"), drag("s", "q", 1)),
    edit(bot(1, "ben"), make("t", "q")),
    edit(bot(1, "ben"), make("u", "p")),
  ),
  eachHeld(["q"], edit(bot(1, "ben"), move("r", "", "q")), edit(bot(1, "ben"), move("s", "q", ""))),
  held(["q"], edit(ann, move("r", "", "q")), edit(bot(1, "ben"), x("r"))),
  stored,
  each(
    upTo(edit(bot(1, "ben"), drag("r", "", 1)), 4),
    edit(bot(1, "ben"), drag("r", "", 1)),
    edit(bot(1, "ben"), drag("r", "q", 1)),
  ),
  reloaded,
]);

const everyKind = (id: string, parentId: string): ReadonlyArray<Change> => [
  x(id),
  drag(id, parentId, 1),
  reorder(id, parentId, "70"),
  move(id, parentId, parentId, { hex: "60" }),
  move(id, null, "r"),
  move("r", "", id),
  make(`in ${id}`, id),
  remove(id, parentId),
];

const whatAHoldCovers = told(({ edit }) => [
  runsOf(bot(1)),
  each(edit(ann, ...small)),
  ["a", "p", "q", "s", "r"].flatMap((id) => [
    held(
      [id],
      ...["a", "p", "q", "s"].flatMap((other) =>
        everyKind(other, { a: "p", p: "q", q: "", s: "q" }[other] ?? "").map((change) =>
          edit(bot(1), change),
        ),
      ),
    ),
    forget,
  ]),
  held(["p"], ...everyKind("p", "q").map((change) => edit(ben, change))),
  stored,
  reloaded,
]);

const everyLevel = told(({ edit }) => {
  const [low, middle] = [deepest / 2, `c${deepest / 2}`];

  const all = (ids: ReadonlyArray<string>): ReadonlyArray<Op> => [
    held(
      ids,
      ...[1, 2, low - 1, low, low + 1, deepest - 1, deepest].map((level) =>
        edit(bot(1), x(`c${level}`)),
      ),
      ...[0, 1, low - 1, low, low + 1, deepest - 1].map((level) =>
        edit(bot(1), make(`n${level}`, level === 0 ? "" : `c${level}`)),
      ),
      ...[0, 1, low - 1, low, deepest - 1].map((level) =>
        edit(bot(1), move("m", null, level === 0 ? "" : `c${level}`)),
      ),
      edit(bot(1), move(`c${low}`, `c${low - 1}`, "")),
      edit(bot(1), drag("m", "", 2)),
    ),
    forget,
  ];

  return [
    runsOf(bot(1)),
    each(edit(ann, ...chain(deepest), make("m"))),
    all(["c1"]),
    all([`c${deepest}`]),
    all([middle]),
    all(["c1", `c${deepest}`]),
    all([middle, "m"]),
  ];
});

const reasons: ReadonlyArray<readonly [string, ReadonlyArray<Change>]> = [
  ["r", [drag("r", "q", 1)]],
  ["r", [reorder("r", "q", "70")]],
  ["r", [move("r", "q", "")]],
  ["r", [remove("r", "q")]],
  ["r", [move("r", "", "gone")]],
  ["gone", [make("n", "gone")]],
  ["r", [move("r", "", "never")]],
  ["never", [make("n", "never")]],
  ["q", [move("q", "", "a")]],
  ["q", [move("q", "", "q")]],
  ["p", [move("p", "q", "a")]],
  [`c${deepest}`, [make("n", `c${deepest}`)]],
  [`c${deepest}`, [move("r", "", `c${deepest}`)]],
  ["r", [move("r", "", `c${deepest}`)]],
  ["q", [move("q", "", `c${deepest - 1}`)]],
  ["p", [remove("p", "q")]],
  ["a", [remove("q")]],
];

const everyReason = told(({ edit }) => {
  const before = 5;

  return [
    runsOf(bot(1)),
    each(
      edit(ann, ...small, ...chain(deepest), make("card"), make("gone")),
      edit(ann, remove("gone")),
      edit(ann, x("card"), drag("r", "", 7), reorder("r", "", "70"), drag("q", "", 7)),
      edit(ann, drag("p", "q", 7), reorder("p", "q", "70")),
    ),
    reasons.flatMap(([id, bad]) => {
      const say = (seen: number, ...changes: ReadonlyArray<Change>): Proposal =>
        upTo(edit(bot(1), ...changes), seen);

      return [
        held([id], say(before, ...bad), say(2, ...bad)),
        held(["card"], say(before, ...bad), say(2, ...bad), say(before, ...bad, x("card"))),
        held(["card"], say(before, x("card"), ...bad), say(3, ...bad, x("card"))),
        held([], say(before, ...bad), say(3, x("card"), ...bad), say(3, ...bad, x("card"))),
        held([id, "card"], edit(ann, ...bad)),
      ];
    }),
  ];
});

const treeInOneGroup = told(({ edit, undo }) => [
  runsOf(bot(1), cat(2)),
  each(edit(ann, ...small, object("own", ["x"])), edit(cat(2), x("r"), x("own"), x("a"))),
  held(
    ["p", "new"],
    ...[edit(bot(1), x("r", 2)), edit(ann, move("r", "", "a")), edit(bot(1), x("r", 3))],
    ...[edit(ann, move("r", "a", "s")), edit(bot(1), x("r", 4)), edit(bot(1), x("s"))],
    ...[edit(ann, move("p", "q", "s")), edit(bot(1), x("s", 2)), edit(bot(1), x("r", 5))],
    ...[edit(ann, move("s", "q", "")), edit(bot(1), x("q")), edit(bot(1), make("k", "q"))],
    ...[edit(ann, make("new", "k")), edit(bot(1), x("q", 2)), edit(bot(1), x("k"))],
    ...[edit(ann, remove("new", "k")), edit(bot(1), x("k", 2)), edit(bot(1), x("q", 3))],
    ...[edit(ann, move("own", "", "p")), undo(ann, 2), edit(bot(1), x("own", 9))],
  ),
  stored,
  ask,
  reloaded,
]);

const oneOfTwoLeaves = (leave: Change): ReadonlyArray<Op> =>
  told(({ edit }) => [
    runsOf(bot(1)),
    each(edit(ann, make("g"), make("f", "g"), make("a", "f"), make("aa"), make("b", "f"))),
    held(
      ["a", "aa", "b"],
      edit(bot(1), x("f")),
      edit(ann, leave),
      edit(bot(1), x("f", 2)),
      edit(bot(1), x("g")),
      edit(ann, move("b", "f", "")),
      edit(bot(1), x("f", 3)),
      edit(bot(1), x("g", 2)),
    ),
    stored,
    reloaded,
  ]);

const inFrame = numbers(0, 9).map((at) => `c${at}`);

const framed = [
  ...[make("g"), make("f", "g"), ...inFrame.map((id) => make(id, "f")), make("k", "c3")],
  ...[make("l", "k"), make("out"), make("free"), make("empty", "g")],
];

const namesInTheWay = (...last: ReadonlyArray<Op>): ReadonlyArray<Op> =>
  told(({ edit }) => {
    const again = edit(bot(1), x("f"));

    const refused = [
      again,
      again,
      edit(bot(1), x("k")),
      edit(bot(1), make("n", "l")),
      edit(bot(1), make("n", "c3")),
      edit(bot(1), move("free", "", "c5")),
      edit(bot(1), x("out"), x("free"), x("l")),
      edit(bot(1), move("c9", "f", "c1")),
      edit(bot(1), move("empty", "g", "f"), x("c7")),
      edit(bot(1), remove("g")),
      edit(bot(1), x("c2")),
      edit(bot(1), x("c4")),
    ];

    const ids = [...inFrame, "out", "nobody"];

    return [
      runsOf(bot(1)),
      each(edit(ann, ...framed)),
      held(ids, ...refused, edit(bot(1), make("beside", "f"))),
      last,
      held(ids, ...refused.slice(0, 4), edit(bot(1), x("g"))),
      held(inFrame.slice(2), edit(bot(1), x("g", 2)), edit(bot(1), x("c0"), x("c5"))),
      stored,
      reloaded,
    ];
  });

const namesAfterAMove = told(({ edit }) => [
  runsOf(bot(1)),
  each(edit(ann, ...framed)),
  held(
    ["c3", "l", "out"],
    edit(bot(1), x("f")),
    edit(ann, move("k", "c3", "out")),
    edit(bot(1), x("k")),
    edit(bot(1), x("f", 2)),
    edit(ann, move("c3", "f", "")),
    edit(bot(1), x("f", 3)),
    edit(bot(1), x("c3"), x("out")),
    edit(ann, remove("c3")),
    edit(bot(1), x("c3")),
  ),
  stored,
  reloaded,
]);

const intoWhatIsNew = told(({ edit }) => [
  runsOf(bot(1)),
  each(edit(ann, ...small)),
  held(
    ["n", "m", "never", "p"],
    edit(bot(1), make("n"), make("m", "n"), x("m"), move("r", "", "m")),
    edit(bot(1), make("k", "n")),
    edit(bot(1), make("k", "never")),
    edit(bot(1), move("s", "q", "never")),
    edit(bot(1), make("n", "p")),
    edit(bot(1), make("n", "s")),
    edit(bot(1), move("missing", null, "p")),
    edit(bot(1), make("l"), move("s", "q", "l"), make("i", "p")),
  ),
  stored,
  reloaded,
]);

const undoWhile = (ids: ReadonlyArray<string>, by: Author): ReadonlyArray<Op> =>
  told(({ edit, undo }) => [
    runsOf(bot(1), cat(2)),
    each(
      edit(ann, ...small, make("gone", "s"), object("old", ["x"])),
      edit(bot(1), ...["q", "r", "p", "s", "a", "gone", "old"].map((id) => x(id))),
      edit(ann, x("s", 2), remove("gone", "s")),
    ),
    held(ids, undo(by, 1)),
    stored,
    ask,
    held([], undo(ben, 1)),
    reloaded,
  ]);

const undoAfterAMove = (from: string, to: string): ReadonlyArray<Op> =>
  told(({ edit, undo }) => [
    runsOf(bot(1)),
    each(
      edit(ann, make("group"), make("held", "group"), object("card", ["x"])),
      edit(ann, move("card", "", from)),
      edit(bot(1), x("card"), set("card", "new")),
    ),
    held(["held"], edit(ann, move("card", from, to)), undo(ben, 1), undo(ann, 1)),
    stored,
    ask,
    reloaded,
  ]);

const undoOfMore = told(({ edit, undo }) => {
  const works: ReadonlyArray<ReadonlyArray<Change>> = [
    [drag("s", "q", 1)],
    [reorder("s", "q", "70")],
    [move("s", "q", "")],
    [make("new")],
    [remove("s", "")],
  ];

  return [
    runsOf(...works.map((_, at) => bot(at + 1))),
    each(
      edit(ann, ...small),
      ...works.map((changes, at) => edit(bot(at + 1), x("r", at), ...changes)),
    ),
    held(["s"], ...works.map((_, at) => undo(ann, at + 1))),
    ask,
    reloaded,
    held([], ...works.map((_, at) => undo(ann, at + 1))),
  ];
});

const whatWasNotSeen = told(({ edit }) => {
  const news: ReadonlyArray<Change> = [
    x("s", 5),
    drag("s", "q", 5),
    reorder("s", "q", "71"),
    move("s", "q", "q", { hex: "72" }),
    move("s", "q", "r"),
  ];

  const asked = (parentId: string): ReadonlyArray<Change> => [
    x("s", 6),
    set("s", "never"),
    drag("s", parentId, 6),
    reorder("s", parentId, "61"),
    move("s", parentId, "p"),
    move("s", null, "p"),
    remove("s", parentId),
  ];

  return [
    runsOf(bot(1), cat(2)),
    each(edit(ann, ...small, set("s", "x"))),
    news.flatMap((change, at) =>
      [ann, cat(2), bot(1)].flatMap((by) =>
        (at === news.length - 1 ? ["q", "r"] : ["q"])
          .flatMap(asked)
          .flatMap((next) => [
            held(
              [],
              edit(by, change),
              ...[0, 2, 3, 4].map((seen) => upTo(edit(bot(1), next), seen)),
            ),
            forget,
          ]),
      ),
    ),
  ];
});

const inAGuess = told(({ edit }) => {
  const open = [
    upTo(edit(bot(1), drag("s", "q", 1)), 2),
    edit(bot(1), drag("s", "", 1)),
    edit(bot(1), make("n", "p"), x("p")),
  ];

  return [
    runsOf(bot(1)),
    each(edit(ann, ...small), edit(ann, drag("s", "q", 9))),
    ask,
    preview(...open),
    ask,
    held(["p"], ...open),
    each(...open),
    preview(...open),
    ask,
  ];
});

const strangeIds = ["a", "A", "aa", "é", "e\u0301", "～", "𐀀", "\u0000", "x".repeat(64)];

const at = (id: string): number => strangeIds.indexOf(id);

const byTheirBytes = told(({ edit }) => [
  runsOf(bot(1)),
  each(edit(ann, ...strangeIds.map((id, at) => make(id, strangeIds[at - 1])), make("beside"))),
  strangeIds.flatMap((id) => [
    held([id], ...strangeIds.map((one) => edit(bot(1), make(`in ${at(one)}`, one)))),
    forget,
  ]),
  held(["beside"], ...strangeIds.map((one) => edit(bot(1), x(one)))),
  stored,
  reloaded,
]);

/**
 * The most work that a hold can make: as many held ids as the limit, half of them on the deepest
 * level, and a group in which every edit of an agent follows a move.
 */
export const mostHolds = told(({ edit }) => {
  const half = maxCount.heldIds / 2;
  const deep = numbers(1, half).map((number) => `d${number}`);
  const flat = numbers(1, half).map((number) => `f${number}`);
  const inOne = 2000;

  const inParts = (ids: ReadonlyArray<string>, parentId: string): ReadonlyArray<Proposal> =>
    numbers(0, Math.ceil(ids.length / inOne) - 1).map((part) =>
      edit(ann, ...ids.slice(part * inOne, (part + 1) * inOne).map((id) => make(id, parentId))),
    );

  return [
    runsOf(bot(1)),
    each(
      edit(ann, ...chain(deepest - 1), make("side"), make("free"), make("card")),
      ...inParts(deep, `c${deepest - 1}`),
      ...inParts(flat, "side"),
    ),
    held(
      [...deep, ...flat],
      ...numbers(1, 12).flatMap((round) => [
        edit(ann, round % 2 === 1 ? move("card", "", "free") : move("card", "free", "")),
        edit(bot(1), x("card", round)),
        edit(bot(1), x("c1", round)),
      ]),
    ),
    stored,
  ];
});

const largest = told(({ edit }) => [
  runsOf(bot(1)),
  each(edit(ann, make("p"), filled("full", 262_144)), edit(ann, move("full", "", "p"))),
  eachHeld(["full"], edit(bot(1), make("n", "p")), edit(bot(1), move("full", "p", ""))),
  eachHeld(["n"], edit(bot(1), move("full", "p", "")), edit(bot(1), remove("p"))),
  reloaded,
]);

export const heldTreeCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "held tree: the example": example,
  "held tree: each change of each object": whatAHoldCovers,
  "held tree: from the first level to the last": everyLevel,
  "held tree: before and after every other reason": everyReason,
  "held tree: moves in the same group": treeInOneGroup,
  "held tree: one of two held children moves away, and another id lies between them":
    oneOfTwoLeaves(move("a", "f", "")),
  "held tree: one of two held children is deleted, and another id lies between them":
    oneOfTwoLeaves(remove("a", "f")),
  "held tree: the names of what is in the way": namesInTheWay(stored),
  "held tree: the names, and the group is dropped": namesInTheWay(tooLarge),
  "held tree: the names, and the group is forgotten": namesInTheWay(forget),
  "held tree: the names after moves in the same group": namesAfterAMove,
  "held tree: into objects of the same edit": intoWhatIsNew,
  "held tree: an undo while a child is held": undoWhile(["p"], ben),
  "held tree: an undo while the outer one is held": undoWhile(["q"], cat(2)),
  "held tree: an undo while something beside is held": undoWhile(["s", "gone"], bot(1)),
  "held tree: an undo after a move into a held object": undoAfterAMove("", "held"),
  "held tree: an undo after a move out of a held object": undoAfterAMove("held", "group"),
  "held tree: an undo of more than fields": undoOfMore,
  "held tree: what somebody else wrote since": whatWasNotSeen,
  "held tree: a guess": inAGuess,
  "held tree: ids by their bytes": byTheirBytes,
  "held tree: as many ids as the limit, half on the deepest level": mostHolds,
  "held tree: a large object": largest,
};
