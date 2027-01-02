import { farthest, maxLevels } from "./messages.ts";
import type { Author, Change, Field, Proposal } from "./messages.ts";
import { drag, longestKey, make, move, remove, reorder } from "./placing.ts";
import { mostClosedRuns, undoLimit } from "./runs.ts";
import type { Op } from "./run.ts";
import type { Damage } from "./damage.ts";
import {
  ann,
  ask,
  ben,
  bot,
  decide,
  each,
  filled,
  forget,
  reloaded,
  runsOf,
  set,
  shortNames,
  stored,
  Story,
  textOf,
  together,
  whole,
} from "./story.ts";
import { nothing, sortedIds } from "./values.ts";

type Step = Change | ReadonlyArray<Change>;

const authors = { run: bot(1), two: bot(2, "ann", "cat"), ann, ben } as const;

type Done = readonly [keyof typeof authors, ...ReadonlyArray<Step>];

interface Around {
  readonly before?: ReadonlyArray<Change>;
  readonly heldIds?: ReadonlyArray<string>;
  readonly runs?: ReadonlyArray<number>;
  readonly by?: Author;
}

const isMany = (step: Step): step is ReadonlyArray<Change> => "length" in step;

const numbered = (name: string, value: number): Field => ({ name, value: whole(value) });

const canvas = [
  make("q", "", { point: { x: 100, y: 10 } }),
  make("p", "q", { fields: [numbered("x", 0)], point: { x: 5, y: 1 } }),
  make("r", "", { hex: "90" }),
];

const snapshot: ReadonlyArray<Op> = [
  { tag: "part", turn: "start" },
  { tag: "part", turn: "rest" },
];

const story = (
  done: ReadonlyArray<Done>,
  { before = canvas, heldIds = [], runs = [1], by = ben }: Around = {},
): ReadonlyArray<Op> => {
  const { edit, undo } = new Story();

  const edits = done.flatMap(([who, ...steps]) =>
    steps.map((step) => edit(authors[who], ...(isMany(step) ? step : [step]))),
  );

  return [
    ...runsOf(authors.run, authors.two),
    ...each(edit(ann, ...before), ...edits),
    ...snapshot,
    ask,
    ...runs.flatMap((run): ReadonlyArray<Op> => [
      { tag: "decide", proposals: [undo(by, run)], heldIds: sortedIds(heldIds) },
      stored,
    ]),
    ask,
    ...snapshot,
    reloaded,
  ];
};

const toTop = move("p", "q", "", { point: { x: 7, y: 7 } });

const x = (id: string, value = 1): Change => set(id, "x", whole(value));

const chain = (levels: number): ReadonlyArray<Change> =>
  Array.from({ length: levels }, (_, at) => make(`c${at + 1}`, at === 0 ? "" : `c${at}`));

const moves = {
  "a move and what follows it": story([["run", toTop, drag("p", "", 9), reorder("p", "", "a0")]]),
  "a drag and an order, each back to somebody else": story([
    ["run", drag("p", "q", 9), reorder("p", "q", "a0"), drag("p", "q", 8)],
    ["ben", drag("r", "", 4)],
  ]),
  "a drag before the move": story([["run", drag("p", "q", 9), toTop]]),
  "an order before the move": story([["run", reorder("p", "q", "a0"), toTop]]),
  "somebody drags after the move": story([
    ["run", toTop],
    ["ben", drag("p", "", 3)],
  ]),
  "somebody orders after the move": story([
    ["run", toTop],
    ["ben", reorder("p", "", "70")],
  ]),
  "somebody drags after the move, and the run too": story([
    ["run", toTop],
    ["ben", drag("p", "", 3)],
    ["run", drag("p", "", 4)],
  ]),
  "somebody orders after the move, and the run too": story([
    ["run", toTop],
    ["ben", reorder("p", "", "70")],
    ["run", reorder("p", "", "60")],
  ]),
  "somebody drags between two moves": story([
    ["run", toTop],
    ["ben", drag("p", "", 3)],
    ["run", move("p", "", "r")],
  ]),
  "somebody orders between two moves": story([
    ["run", toTop],
    ["ben", reorder("p", "", "70")],
    ["run", move("p", "", "r")],
  ]),
  "somebody drags between, and the run drags before it moves": story([
    ["run", toTop],
    ["ben", drag("p", "", 3)],
    ["run", drag("p", "", 4), move("p", "", "r"), drag("p", "r", 5)],
  ]),
  "somebody orders between, and the run orders before it moves": story([
    ["run", toTop],
    ["ben", reorder("p", "", "70")],
    ["run", reorder("p", "", "60"), move("p", "", "r"), reorder("p", "r", "50")],
  ]),
  "somebody moves between two moves": story([
    ["run", toTop],
    ["ben", move("p", "", "r")],
    ["run", move("p", "r", "")],
  ]),
  "somebody moves after the move": story([
    ["run", toTop],
    ["ben", move("p", "", "r")],
  ]),
  "a move in its own parent": story([["run", move("p", "q", "q", { hex: "20" }), x("p")]]),
  "home between two moves of the run": story([["run", toTop, move("p", "", "q", { hex: "90" })]]),
  "a move only half of which is new, and a delete": story([
    ["run", toTop],
    ["ben", drag("p", "", 3)],
    ["run", move("p", "", "r"), remove("p", "r")],
  ]),
  "two runs, the first one undone first": story(
    [
      ["run", toTop],
      ["two", drag("p", "", 3)],
    ],
    {
      runs: [1, 2],
    },
  ),
  "two runs, the second one undone first": story(
    [
      ["run", toTop],
      ["two", drag("p", "", 3)],
    ],
    {
      runs: [2, 1],
    },
  ),
};

const blocked = {
  "its parent is gone": story([
    ["run", toTop],
    ["ben", remove("q")],
  ]),
  "its parent lies in it": story([
    ["run", toTop],
    ["ben", move("q", "", "p")],
  ]),
  "its parent is full": story(
    [
      ["run", move("p", "q", "")],
      ["ben", move("q", "", `c${maxLevels.canvasObject - 2}`), make("t", "p")],
    ],
    { before: [...chain(maxLevels.canvasObject), make("q"), make("p", "q")] },
  ),
  "the last move goes first": story([
    ["run", move("p", "q", "")],
    ["ben", move("r", "", "p")],
    ["run", move("r", "p", "")],
    ["ben", move("q", "", "r")],
  ]),
  "the last move of one edit goes first": story(
    [
      ["run", [move("p", "q", ""), move("r", "p", "")]],
      ["ben", move("q", "", "r")],
    ],
    { before: [make("q"), make("p", "q"), make("r", "p")] },
  ),
  "a home between two moves in each other": story([
    ["run", toTop],
    ["ben", move("q", "", "p")],
    ["run", move("q", "p", ""), x("p", 5)],
  ]),
};

const removed = {
  "free, and gone": story([["run", make("n", "q"), x("n")]]),
  "deleted by the run too": story([["run", [make("n", "q")], remove("n", "q")]]),
  "somebody set a field of it": story([
    ["run", make("n", "q")],
    ["ben", x("n")],
  ]),
  "somebody set a field that the run had set": story([
    ["run", make("n", "q", { fields: [numbered("x", 0), numbered("y", 0)] }), x("n", 2)],
    ["ben", x("n", 3)],
    ["run", x("n", 4), set("n", "z")],
  ]),
  "somebody dragged it": story([
    ["run", make("n", "q")],
    ["ben", drag("n", "q", 3)],
  ]),
  "somebody moved it, and the run moved it again": story([
    ["run", make("n", "q")],
    ["ben", move("n", "q", "r")],
    ["run", move("n", "r", "")],
  ]),
  "somebody put something in it": story([
    ["run", make("n", "q")],
    ["ben", move("r", "", "n")],
  ]),
  "the run put something in it": story([["run", make("n"), move("p", "q", "n")]]),
  "two in each other": story([["run", make("n"), make("m", "n"), make("k", "m")]]),
  "its card can only go home after it is gone": story(
    [["run", move("p", "c63", ""), make("n", "p")]],
    { before: [...chain(63), make("p", "c63")] },
  ),
  "a card wants it": story([
    ["run", make("n")],
    ["ben", move("p", "q", "n")],
    ["run", move("p", "n", "r")],
  ]),
  "a card wants it, and it lies in that card": story([
    ["run", make("n")],
    ["ben", move("p", "q", "n")],
    ["run", move("p", "n", "r"), move("n", "", "p")],
  ]),
  "a card wants it, and cannot": story([
    ["run", make("n")],
    ["ben", move("p", "q", "n")],
    ["run", move("p", "n", "r")],
    ["ben", move("n", "", "p")],
  ]),
};

const back = {
  "in its parent": story([["run", x("p"), remove("p", "q")]]),
  "after a move": story([["run", toTop, remove("p")]]),
  "two in each other": story([["run", [remove("p", "q"), remove("q")]]]),
  "its parent is gone": story([
    ["run", remove("p", "q")],
    ["ben", remove("q")],
  ]),
  "it comes to the top after a new object is gone": story([
    ["run", make("n", "", { hex: "c0" }), remove("p", "q")],
    ["ben", remove("q")],
  ]),
  "its parent is gone, and the next one is there": story(
    [
      ["run", remove("s", "p")],
      ["ben", remove("p", "q")],
    ],
    { before: [...canvas, make("s", "p", { point: { x: 50, y: 5 } })] },
  ),
  "its parent is gone, and the next one is on the last level": story(
    [
      ["run", remove("s", "p")],
      ["ben", remove("p", "q"), move("q", "r", `c${maxLevels.canvasObject - 1}`)],
    ],
    {
      before: [
        ...chain(maxLevels.canvasObject - 1),
        make("r"),
        make("q", "r"),
        make("p", "q"),
        make("s", "p"),
      ],
    },
  ),
  "some of it is work of somebody else": story([
    ["run", x("p"), set("p", "y")],
    ["ben", x("p", 5), drag("p", "q", 77)],
    ["run", remove("p", "q")],
  ]),
  "the home is gone, the parent of the delete is there": story([
    ["run", toTop, move("p", "", "r")],
    ["ben", remove("q")],
    ["run", remove("p", "r")],
  ]),
  "it lies too far away": story(
    [
      ["run", remove("p", "q")],
      ["ben", remove("q")],
    ],
    {
      before: [
        make("q", "", { point: { x: farthest, y: -farthest } }),
        make("p", "q", { point: { x: 1, y: -1 } }),
      ],
    },
  ),
  "beside one with the highest key": story(
    [
      ["run", remove("p", "q")],
      ["ben", remove("q")],
    ],
    {
      before: [
        make("q"),
        make("p", "q"),
        {
          kind: {
            case: "create",
            value: {
              ...{ objectId: "z", type: "t", fields: [], point: { x: 0, y: 0 } },
              place: { parentId: "", order: longestKey },
            },
          },
          seenUpTo: 0,
        },
      ],
    },
  ),
  "beside one whose key ends in 255": story(
    [
      ["run", remove("p", "q")],
      ["ben", remove("q")],
    ],
    {
      before: [make("q"), make("p", "q"), make("z", "", { hex: "900000ff" })],
    },
  ),
  "the canvas is empty": story([
    ["run", remove("p", "q")],
    ["ben", remove("q"), remove("r")],
  ]),
  "more than one, in their old order": story(
    [
      ["run", [remove("s", "q"), remove("p", "q"), remove("t", "q")]],
      ["ben", remove("q")],
    ],
    { before: [...canvas, make("s", "q", { hex: "20" }), make("t", "q", { hex: "a0" })] },
  ),
  "one that the run made, because a card goes home into it": story([
    ["run", make("n")],
    ["ben", move("p", "q", "n")],
    ["run", [remove("p", "n"), remove("n")]],
  ]),
  "one that the run made, with work of somebody else": story([
    ["run", make("n")],
    ["ben", x("n")],
    ["run", remove("n")],
  ]),
  "the run itself asks": story(
    [
      ["run", remove("p", "q")],
      ["ben", remove("q")],
    ],
    {
      by: authors.run,
    },
  ),
  "somebody uses it after the undo": [
    ...story([["run", remove("p", "q")]]),
    ...each(new Story("B").edit(ben, x("p", 9), remove("p", "q"))),
    reloaded,
  ],
};

const held = {
  "a moved card": story([["run", toTop, x("p")]], { heldIds: ["p"] }),
  "a moved card that somebody dragged": story(
    [
      ["run", toTop],
      ["ben", drag("p", "", 3)],
    ],
    {
      heldIds: ["p"],
    },
  ),
  "a moved card that somebody dragged, and the run too": story(
    [
      ["run", toTop],
      ["ben", drag("p", "", 3)],
      ["run", drag("p", "", 4)],
    ],
    { heldIds: ["p"] },
  ),
  "a moved card that somebody ordered, and the run too": story(
    [
      ["run", toTop],
      ["ben", reorder("p", "", "70")],
      ["run", reorder("p", "", "60")],
    ],
    { heldIds: ["p"] },
  ),
  "the home of a card": story([["run", toTop]], { heldIds: ["q"] }),
  "a drag": story([["run", drag("p", "q", 9)]], { heldIds: ["q"] }),
  "a new object": story([["run", make("n", "q"), x("n")]], { heldIds: ["n"] }),
  "a new object, for what lies in it": story([["run", make("n"), move("p", "q", "n")]], {
    heldIds: ["p"],
  }),
  "the parent of a deleted card": story([["run", remove("p", "q")]], { heldIds: ["q"] }),
  "a deleted card, which nobody can hold": story([["run", [remove("p", "q"), remove("q")]]], {
    heldIds: ["p", "q"],
  }),
  "something else": story([["run", toTop]], { heldIds: ["r"] }),
};

const heldAsChanged: ReadonlyArray<Op> = (() => {
  const { edit, undo } = new Story();
  const proposals = [undo(ben, 1)];
  const damage = "undo_kept_held_as_changed";

  return [
    ...runsOf(authors.run),
    ...each(edit(ann, ...canvas), edit(authors.run, x("p"))),
    { tag: "load", proposals, damage, afterOff: 0, heldIds: ["p"] },
    reloaded,
  ];
})();

const long = textOf("x".repeat(60_000));

const noRoom = story(
  [
    ["run", set("o", "z", nothing), x("o")],
    ["ben", set("o", "y", textOf("x".repeat(3000)))],
  ],
  { before: [filled("o", 200_000), set("o", "z", long), x("o", 7)] },
);

const roomFromAnother = story([["run", set("o", "k", nothing), set("o", "z", long)]], {
  before: [filled("o", 200_000), set("o", "k", long), set("o", "z", nothing)],
});

const inEdits = (
  { edit }: Story,
  author: Author,
  changes: ReadonlyArray<Change>,
  most = 1000,
): ReadonlyArray<Proposal> =>
  Array.from({ length: Math.ceil(changes.length / most) }, (_, at) =>
    edit(author, ...changes.slice(most * at, most * (at + 1))),
  );

const andThen = (
  tale: Story,
  count: number,
  last: Change,
  [above, full]: readonly [Damage | null, Damage],
): ReadonlyArray<Op> => {
  const proposals = [tale.undo(ben, 1)];

  return [
    ...each(tale.end(bot(1), 1), tale.start(bot(count + 2))),
    ...each(tale.edit(bot(count + 2), last)),
    ...snapshot,
    ...each(tale.undo(ben, count + 2)),
    ...(above ? [{ tag: "load", proposals, damage: above, afterOff: 0 } as const] : []),
    decide(...proposals),
    forget,
    { tag: "load", proposals, damage: full, afterOff: 0 },
    ask,
    reloaded,
  ];
};

const inTheRun = (proposal: Proposal): Op => ({
  tag: "load",
  proposals: [proposal],
  damage: "run_above_its_limits",
  afterOff: 0,
});

const fullOfItems: ReadonlyArray<Op> = (() => {
  const tale = new Story();
  const names = shortNames(1014);
  const left = undoLimit.items - 3 - 20 * 1015 - 1;

  const all = shortNames(21).map((id, at) => ({
    id: `o${id}`,
    names: at < 20 ? names : names.slice(0, left),
  }));

  const creates = all.map(({ id, names: own }) =>
    make(id, "", { fields: own.map((name) => ({ name, value: nothing })) }),
  );

  const sets = all.flatMap(({ id, names: own }) => own.map((name) => set(id, name, nothing)));
  const before = [...inEdits(tale, ann, creates, 3), ...inEdits(tale, bot(1), sets, 4000)];
  const last = drag(all[0]?.id ?? "", "", 1);
  const above = make("one more");

  return [
    ...runsOf(bot(1)),
    ...each(...before, tale.edit(bot(1), last)),
    decide(tale.edit(bot(1), above)),
    inTheRun(tale.edit(ben, above)),
    ...andThen(tale, before.length + 2, above, [null, "undo_with_all_items"]),
  ];
})();

const fullOfBytes: ReadonlyArray<Op> = (() => {
  const tale = new Story();
  const { bytes } = undoLimit;
  const [size, objects] = [64_000, 22];
  const all = shortNames(objects).map((id) => `o${id}`);
  const names = ["a", "b", "c"];
  const line = 64 + 2;
  const ofFields = bytes - 1024 - 3 * 160 - objects * line;
  const isLast = (at: number): boolean => at === objects * names.length - 1;
  const count = objects * names.length;
  const lastSize = ofFields - count * 33 - (count - 1) * size;
  const sizeAt = (at: number): number => (isLast(at) ? lastSize : size);

  const creates = all.map((id, at) =>
    make(id, "", {
      fields: names.map((name, inner) => ({
        name,
        value: textOf("x".repeat(sizeAt(at * names.length + inner))),
      })),
    }),
  );

  const sets = all.flatMap((id) => names.map((name) => set(id, name, nothing)));
  const lastObject = all.at(-1) ?? "";
  const longer = set(lastObject, "d", textOf("x".repeat(lastSize + 1)));

  const before = [
    ...inEdits(tale, ann, creates, 3),
    tale.edit(ann, longer),
    ...inEdits(tale, bot(1), sets.slice(0, -1), 12),
  ];

  const above = set("more", "x", nothing);

  return [
    ...runsOf(bot(1)),
    ...each(...before, tale.edit(ann, make("more"))),
    decide(tale.edit(bot(1), set(lastObject, "d", nothing))),
    inTheRun(tale.edit(ben, set(lastObject, "d", nothing))),
    ...each(tale.edit(bot(1), ...sets.slice(-1))),
    decide(tale.edit(bot(1), above)),
    ...andThen(tale, before.length + 3, above, ["undo_one_byte_too_many", "undo_with_all_bytes"]),
  ];
})();

const manyMoves: ReadonlyArray<Op> = (() => {
  const tale = new Story();
  const ids = shortNames(10_000);
  const creates = [make("home"), make("other"), ...ids.map((id) => make(id, "home"))];
  const away = ids.map((id) => move(id, "home", "other"));

  return [
    ...runsOf(bot(1)),
    ...each(...inEdits(tale, ann, creates, 1200), ...inEdits(tale, bot(1), away, 1200)),
    ...together(tale.undo(ben, 1)),
    reloaded,
  ];
})();

const noRoomForWriters: ReadonlyArray<Op> = (() => {
  const tale = new Story();
  const names = shortNames(1014);
  const ids = shortNames(20).map((id) => `o${id}`);

  const creates = ids.map((id) =>
    make(id, "", { fields: names.map((name) => ({ name, value: nothing })) }),
  );

  const sets = ids.flatMap((id) => names.map((name) => set(id, name, nothing)));
  const others = shortNames(120).map((name, at) => tale.edit({ id: `w${at}` }, set("o\0", name)));

  return [
    ...runsOf(bot(1)),
    ...each(...inEdits(tale, ann, creates, 3), ...inEdits(tale, bot(1), sets, 4000)),
    ...together(...others),
    ...together(tale.undo(ben, 1)),
    reloaded,
  ];
})();

const backAndAwayAgain: ReadonlyArray<Op> = (() => {
  const tale = new Story();

  return [
    ...runsOf(bot(1), bot(2)),
    ...each(tale.edit(bot(1), make("n")), tale.edit(bot(2), remove("n"))),
    ask,
    ...together(tale.undo(ben, 2), tale.undo(ben, 1)),
    ask,
    ...snapshot,
    reloaded,
  ];
})();

const longBesideShort: ReadonlyArray<Op> = (() => {
  const tale = new Story();
  const others = Array.from({ length: mostClosedRuns + 1 }, (_, at) => 4 + 2 * at);
  const [first = 0, second = 0] = others;

  return [
    ...each(tale.edit(ann, ...canvas), tale.start(bot(2)), tale.edit(bot(2), toTop)),
    ...together(...others.flatMap((run) => [tale.start(bot(run)), tale.end(bot(run), run)])),
    ...snapshot,
    decide(tale.undo(ben, first)),
    decide(tale.edit(bot(first), x("p"))),
    decide(tale.end(ben, first)),
    ...each(tale.undo(ben, second)),
    ...each(tale.edit(bot(2), x("p", 5)), tale.end(bot(2), 2)),
    ...snapshot,
    ...each(tale.undo(ben, 2)),
    ask,
    reloaded,
    decide(tale.undo(ben, 2)),
    decide(tale.undo(ben, first)),
    decide(tale.undo(ben, 9999)),
  ];
})();

const named = (
  name: string,
  cases: Readonly<Record<string, ReadonlyArray<Op>>>,
): ReadonlyArray<readonly [string, ReadonlyArray<Op>]> =>
  Object.entries(cases).map(([one, ops]) => [`undo: ${name}: ${one}`, ops]);

export const undoCases: Readonly<Record<string, ReadonlyArray<Op>>> = Object.fromEntries([
  ...named("a place", moves),
  ...named("blocked", blocked),
  ...named("a new object", removed),
  ...named("a deleted object", { ...back, "back and away again in one group": backAndAwayAgain }),
  ...named("held", { ...held, "a wrong mark in the log": heldAsChanged }),
  ...named("a limit", {
    "the object has no room": noRoom,
    "one field makes room for another": roomFromAnother,
    "as many items as fit, and one more": fullOfItems,
    "as many bytes as fit, and one more": fullOfBytes,
    "10,000 moves": manyMoves,
    "no room for every writer": noRoomForWriters,
    "a long run beside 1,001 short ones": longBesideShort,
  }),
]);
