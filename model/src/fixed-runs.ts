import { runDamages, runsAsStored, strangeField } from "./damage.ts";
import type { Damage } from "./damage.ts";
import { maxSize, RunEnd } from "./messages.ts";
import type { Author, Proposal } from "./messages.ts";
import { drag, make as place, move, remove as drop, reorder } from "./placing.ts";
import { mostClosedRuns } from "./runs.ts";
import type { Op } from "./run.ts";
import {
  ann,
  ask,
  askAll,
  ben,
  bot,
  decide,
  each,
  filled,
  forget,
  make,
  preview,
  reloaded,
  remove,
  runsOf,
  set,
  Story,
  stored,
  textOf,
  together,
  tooLarge,
  whole,
} from "./story.ts";
import { nothing } from "./values.ts";

const told = (tell: (story: Story) => ReadonlyArray<ReadonlyArray<Op> | Op>): ReadonlyArray<Op> =>
  tell(new Story()).flat();

const tried = (...proposals: ReadonlyArray<Proposal>): ReadonlyArray<Op> =>
  proposals.map((one) => decide(one));

const mainStory: ReadonlyArray<Op> = told(({ edit, start, undo }) => {
  const click = undo(ben, 4);
  const second = undo(ann, 4);

  return [
    each(...["c1", "c2", "c3"].map((id) => edit(ann, make(id, ["week"], whole(10))))),
    each(start(bot(4), "Move by a week", 3)),
    each(edit(bot(4), ...["c1", "c2", "c3"].map((id) => set(id, "week", whole(11))))),
    each(edit(ann, set("c3", "week", whole(20)))),
    ask,
    each(click),
    ask,
    tried(second, edit(bot(4), set("c1", "week", whole(12))), undo(bot(4), 4)),
    ask,
    reloaded,
    tried(click, second),
  ];
});

const whatWasThere: ReadonlyArray<Op> = told(({ edit, undo }) => [
  runsOf(bot(1), bot(2)),
  each(
    edit(ann, make("o", ["text"], textOf("")), set("o", "nothing", nothing)),
    edit(bot(1), set("o", "gone")),
    undo(ann, 1),
    edit(bot(2), ...["gone", "new", "nothing", "text"].map((name) => set("o", name))),
  ),
  ask,
  each(undo(ben, 2)),
  ask,
  reloaded,
]);

const writtenTwice: ReadonlyArray<Op> = told(({ edit, undo }) => [
  runsOf(bot(1)),
  each(
    edit(ann, make("o", ["x", "y"])),
    edit(bot(1), set("o", "x", whole(1)), set("o", "x", whole(2)), set("o", "y")),
    edit(ben, set("o", "x", whole(3))),
    edit(bot(1), set("o", "x", whole(4))),
    edit(bot(1), set("o", "x", whole(5)), set("o", "y", whole(5))),
    undo(ann, 1),
  ),
  reloaded,
]);

const comesBack: ReadonlyArray<Op> = told(({ edit, undo }) => [
  runsOf(bot(1, "ann", "red"), bot(2, "ann", "blue")),
  each(
    edit(ann, make("card", ["x"])),
    edit(bot(1, "ann", "red"), set("card", "x", whole(1))),
    edit(bot(2, "ann", "blue"), set("card", "x", whole(2))),
    undo(ann, 2),
    edit(bot(1, "ann", "red"), set("card", "x", whole(3))),
    undo(ann, 1),
  ),
  reloaded,
]);

const sameValue: ReadonlyArray<Op> = told(({ edit, undo }) => [
  runsOf(bot(1)),
  each(
    edit(ann, make("o", ["x", "y"])),
    edit(bot(1), set("o", "x", whole(5)), set("o", "y", whole(5))),
    edit(ben, set("o", "x", whole(5))),
    undo(ann, 1),
  ),
  reloaded,
]);

const othersAlike: ReadonlyArray<Op> = told(({ edit, undo }) => [
  runsOf(bot(1), bot(2), bot(3, "ben")),
  each(
    edit(ann, make("o", ["again", "by hand", "for ben", "mine", "the person"])),
    edit(
      bot(1),
      ...["again", "by hand", "for ben", "mine", "the person"].map((name) => set("o", name)),
    ),
    edit(bot(2), set("o", "again", whole(2))),
    edit(bot(3, "ben"), set("o", "for ben", whole(2))),
    edit({ id: "bot" }, set("o", "by hand", whole(2))),
    edit(ann, set("o", "the person", whole(2))),
    undo(ann, 1),
  ),
  reloaded,
]);

const deletedObject: ReadonlyArray<Op> = told(({ edit, undo }) => [
  runsOf(bot(1)),
  each(
    edit(ann, make("a", ["x"]), make("o", ["x", "y"]), make("z", ["x"])),
    edit(bot(1), set("o", "x"), set("o", "y"), set("z", "x"), set("a", "x")),
    edit(ben, remove("o")),
  ),
  ask,
  each(undo(ben, 1)),
  ask,
  reloaded,
]);

const deletedInTheGroup: ReadonlyArray<Op> = told(({ edit, undo }) => [
  runsOf(bot(1)),
  each(
    edit(ann, make("a", ["x"]), make("b", ["x"])),
    edit(bot(1), set("a", "x", whole(1)), set("b", "x", whole(1))),
  ),
  together(edit(ben, remove("b")), undo(ann, 1)),
  ask,
  reloaded,
]);

const createdAndDeleted: ReadonlyArray<Op> = told(({ edit, undo }) => {
  const runs = [1, 2, 3, 4, 5, 6];

  return [
    runsOf(...runs.map((run) => bot(run))),
    each(
      edit(ann, make("o", ["x"]), make("old", ["x"])),
      ...runs.map((run) => edit(bot(run), set("o", `x${run}`))),
      edit(bot(1), make("new1", ["x"])),
      edit(bot(2), remove("old")),
      edit(bot(3), make("new3", ["x"]), remove("new3")),
      edit(bot(4), make("new4")),
      edit(bot(5), make("new5", ["x"])),
      edit(ben, remove("new5")),
    ),
    tried(edit(bot(6), set("o", "y"), make("o"))),
    tried(...runs.slice(0, 5).map((run) => undo(ann, run))),
    each(...runs.map((run) => edit(bot(run), set("o", `x${run}`, whole(2))))),
    tried(...runs.slice(0, 5).map((run) => undo(ann, run))),
    each(undo(ann, 6)),
    reloaded,
    tried(...runs.map((run) => undo(ann, run))),
  ];
});

const undoOfAnOpenRun: ReadonlyArray<Op> = told(({ edit, start, undo }) => {
  const late = edit(bot(1), set("o", "x", whole(2)));

  return [
    runsOf(bot(1)),
    each(edit(ann, make("o", ["x"])), edit(bot(1), set("o", "x")), undo(ann, 1)),
    tried(late),
    each(start(bot(5)), edit(bot(5), set("o", "x", whole(3)))),
    tried(edit(bot(1), set("o", "x", whole(4))), late),
    reloaded,
    tried(edit(bot(1), set("o", "x", whole(4)))),
    each(undo(bot(5), 5)),
    reloaded,
  ];
});

const ends: ReadonlyArray<Op> = told(({ edit, start, end, undo }) => [
  runsOf(bot(1), bot(2), bot(3), bot(4)),
  each(
    edit(ann, make("o", ["a", "b", "c", "d"])),
    ...["a", "b", "c", "d"].map((name, at) => edit(bot(at + 1), set("o", name))),
    end(bot(1), 1),
    end(ann, 2, 2),
    end(bot(4), 3),
  ),
  tried(
    end(ann, 1),
    end(bot(4), 1),
    edit(bot(1), set("o", "a")),
    undo(bot(1), 1),
    undo(bot(1), 2),
    end(bot(1), 4),
  ),
  each(undo(ann, 1)),
  tried(undo(bot(1), 1), undo(bot(2), 1), end(ann, 1), end(ann, 99)),
  each(undo(bot(4), 2), start(bot(15)), undo(bot(15), 3), undo(bot(4), 4)),
  tried(end(bot(4), 4), end(ann, 4), undo(bot(4), 3)),
  reloaded,
  tried(undo(bot(1), 1), undo(ben, 2), undo(bot(3), 3), end(ann, 15, 2)),
]);

const nothingToUndo: ReadonlyArray<Op> = told(({ edit, undo }) => [
  runsOf(bot(1), bot(2)),
  each(
    edit(ann, make("o", ["x"])),
    edit(bot(2), set("o", "x")),
    edit(ben, set("o", "x", whole(2))),
  ),
  ask,
  each(undo(ann, 1), undo(ann, 2)),
  ask,
  tried(edit(bot(1), set("o", "x", whole(3))), edit(bot(2), set("o", "x", whole(3)))),
  reloaded,
]);

const absentAfterAnotherUndo: ReadonlyArray<Op> = told(({ edit, start, undo }) => [
  each(
    edit(ann, make("o", ["x"], whole(1))),
    start(bot(2)),
    edit(bot(2), set("o", "x", whole(2))),
    start(bot(4)),
    edit(bot(4), set("o", "x", whole(3))),
  ),
  { tag: "load", proposals: [undo(ben, 4)], damage: "undo_back_absent", afterOff: 0 },
  each(undo(ann, 2)),
  ask,
  reloaded,
  ask,
]);

const earlierWriterWithTheSameRun: ReadonlyArray<Op> = told(({ edit, start, undo }) => [
  each(
    edit(ann, make("o", ["x"], whole(0))),
    start(bot(2)),
    edit(bot(2), set("o", "x", whole(1))),
    start(bot(4)),
    edit(bot(4), set("o", "x", whole(2))),
  ),
  { tag: "load", proposals: [undo(ben, 4)], damage: "undo_earlier_writer_other", afterOff: 0 },
  each(undo(ann, 2)),
  ask,
  reloaded,
  ask,
]);

const writesItselfAfterAnotherUndo: ReadonlyArray<Op> = told(({ edit, start, undo }) => [
  each(
    edit(ann, make("o", ["x", "y"], whole(1))),
    start(bot(2)),
    edit(bot(2), set("o", "y", whole(2))),
    start(bot(4)),
    edit(bot(4), set("o", "x", whole(2))),
  ),
  { tag: "load", proposals: [undo(ben, 4)], damage: "undo_earlier_writer_of_run", afterOff: 0 },
  each(edit(bot(2), set("o", "x", whole(3))), undo(ann, 2)),
  ask,
  reloaded,
  ask,
]);

const mayNotAct: ReadonlyArray<Op> = told(({ edit, end, undo, request, start }) => {
  const strangers: ReadonlyArray<Author> = [
    bot(99),
    bot(2),
    bot(1, "ann", "cat"),
    bot(1, "ben"),
    { id: "bot", agent: { run: 0, personId: "ann" } },
  ];

  const value = { name: "Work", plannedObjects: 0 };
  const byHand = { sender: { id: "bot" } };

  return [
    runsOf(bot(1), bot(2, "ben")),
    each(edit(ann, make("o", ["x"]))),
    ...strangers.map((one) =>
      tried(edit(one, set("o", "x")), end(one, 1), undo(one, 1), end(one, 99), undo(one, 99)),
    ),
    tried(
      { ...edit(bot(1), set("o", "x")), ...byHand },
      { ...end(bot(1), 1), ...byHand },
      { ...undo(bot(1), 1), ...byHand },
      { ...undo(bot(99), 1), ...byHand },
      end(ann, 99),
      undo(ann, 99),
      undo(ann, 3),
      end(bot(1), 99),
      undo(bot(1), 99),
      start(ann),
      { ...start(bot(1)), ...byHand },
      request(bot(1), { case: "startRun", value }),
      request(bot(99), { case: "startRun", value }),
    ),
    each(edit(bot(1), set("o", "x")), undo(bot(2, "ben"), 1), undo(bot(2, "ben"), 2)),
    reloaded,
  ];
});

const startAgain: ReadonlyArray<Op> = told(({ edit, start, end }) => {
  const first = start(bot(1), "Work", 5);
  const reused = { ...first, edit: { ...first.edit, digest: new Uint8Array(32).fill(9) } };

  return [
    each(first),
    tried(first, reused),
    each(edit(bot(1), make("o"))),
    reloaded,
    tried(first, reused),
    each(end(bot(1), 1)),
    tried(first),
    each(start(bot(4), "Work", 5), edit(bot(4), make("p"))),
    reloaded,
    tried(first, edit(bot(1), make("q"))),
  ];
});

const inOneGroup: ReadonlyArray<Op> = told(({ edit, start, end, undo }) => [
  each(edit(ann, make("o", ["x", "y"]))),
  together(
    start(bot(2)),
    edit(bot(2), set("o", "x")),
    end(bot(2), 2),
    edit(bot(2), set("o", "y")),
    undo(ann, 2),
    undo(ben, 2),
  ),
  ask,
  reloaded,
  together(
    start(bot(6)),
    start(bot(7, "ben")),
    edit(bot(7, "ben"), set("o", "x")),
    edit(bot(6), set("o", "x", whole(2))),
    undo(ann, 6),
    undo(ben, 6),
    edit(bot(6), set("o", "x")),
  ),
  ask,
  reloaded,
]);

const dropped: ReadonlyArray<Op> = told(({ edit, start, undo }) => {
  const first = undo(ann, 1);
  const late = undo(ann, 1);

  return [
    runsOf(bot(1)),
    each(edit(ann, make("o", ["x"])), edit(bot(1), set("o", "x"))),
    ask,
    decide(first),
    forget,
    ask,
    each(edit(bot(1), set("o", "x", whole(2)))),
    decide(late),
    tooLarge,
    ask,
    tried(late),
    each(edit(bot(1), set("o", "x", whole(3))), first),
    ask,
    tried(undo(ben, 1)),
    decide(start(bot(7))),
    forget,
    each(start(bot(7, "ann", "cat"))),
    tried(edit(bot(7), make("p"))),
    each(edit(bot(7, "ann", "cat"), make("p"))),
    decide(start(bot(9))),
    tooLarge,
    tried(edit(bot(9), make("q"))),
    each(start(bot(9, "ben")), edit(bot(9, "ben"), make("q"))),
    reloaded,
  ];
});

const twoRuns = (first: number, second: number): ReadonlyArray<Op> =>
  told(({ edit, undo }) => [
    runsOf(bot(1), bot(2)),
    each(
      edit(ann, make("o", ["x", "y"]), make("p", ["x"])),
      edit(bot(1), set("o", "x", whole(1)), set("p", "x", whole(1)), set("p", "new", whole(1))),
      edit(bot(2), set("o", "x", whole(2)), set("o", "y", whole(2)), set("p", "new", whole(2))),
      edit(bot(1), set("o", "y", whole(3))),
      undo(ann, first),
    ),
    ask,
    reloaded,
    ask,
    each(undo(ben, second)),
    ask,
    reloaded,
  ]);

const twoInOneGroup = (first: number, second: number): ReadonlyArray<Op> =>
  told(({ edit, undo }) => [
    runsOf(bot(1), bot(2)),
    each(
      edit(ann, make("o", ["x", "y"])),
      edit(bot(1), set("o", "x", whole(1)), set("o", "y", whole(1))),
      edit(bot(2), set("o", "x", whole(2))),
    ),
    together(undo(ann, first), undo(ben, second)),
    ask,
    reloaded,
  ]);

const { canvasObject } = maxSize;

const objectAboveItsLimit: ReadonlyArray<Op> = told(({ edit, undo }) => {
  const long = textOf("x".repeat(60_000));

  return [
    runsOf(bot(1)),
    each(
      edit(ann, make("a", ["x"]), filled("o", canvasObject - 60_258), set("o", "z", long)),
      edit(bot(1), set("a", "x"), set("o", "z", nothing)),
      edit(ann, set("o", "y", textOf("x".repeat(100)))),
    ),
    ask,
    tried(undo(ben, 1)),
    ask,
    each(edit(bot(1), set("a", "x", whole(2))), edit(ann, set("o", "y", nothing))),
    tried(undo(ben, 1)),
    each(edit(bot(1), set("o", "y", nothing))),
    reloaded,
    tried(undo(ben, 1)),
    each(edit(ann, set("o", "a", nothing)), undo(ben, 1)),
    reloaded,
  ];
});

const whatChanged = (isLoaded: boolean): ReadonlyArray<Op> =>
  told(({ edit, undo }) => {
    const click = undo(ben, 1);

    return [
      runsOf(bot(1)),
      each(
        edit(ann, make("back", ["x"]), make("both", ["x", "y"]), make("kept", ["x"]), make("z")),
        edit(bot(1), set("back", "x"), set("both", "x"), set("both", "y"), set("kept", "x")),
        edit(ann, set("both", "y", whole(2)), set("kept", "x", whole(2))),
      ),
      ask,
      isLoaded ? { tag: "load", proposals: [click], damage: "none", afterOff: 0 } : each(click),
      ask,
      ask,
      askAll,
    ];
  });

const inAPreview: ReadonlyArray<Op> = told(({ edit, start, end, undo }) => {
  const [second, late, third] = [undo(ann, 1), undo(ben, 1), undo(ben, 3)];

  return [
    runsOf(bot(1), bot(2)),
    each(edit(ann, make("o", ["x"])), edit(bot(1), set("o", "x")), edit(bot(2), set("o", "y"))),
    ask,
    preview(
      start(bot(6)),
      edit(bot(6), set("o", "x", whole(6))),
      edit(ann, set("o", "a", whole(6))),
      end(bot(1), 1),
      edit(bot(1), set("o", "b", whole(6))),
      undo(ann, 1),
      edit(ann, set("o", "c", whole(6))),
      edit(bot(1), set("o", "d", whole(6))),
      undo(ann, 1),
      undo(ann, 99),
    ),
    ask,
    preview(edit(ann, set("o", "e", whole(6)))),
    ask,
    each(second),
    tried(late, third),
    ask,
    preview(second, late, third, edit(ann, set("o", "f")), edit(bot(1), set("o", "g"))),
    ask,
    reloaded,
    preview(second, edit(bot(2), set("o", "h"))),
  ];
});

const numbersInAPreview: ReadonlyArray<Op> = told(({ edit, start, undo }) => {
  const [first, last] = [start(bot(2)), undo(ann, 1)];

  const other = (one: Proposal, at: number, oldest = 1): Proposal => {
    const { edit: next } = edit(ann, set("o", `y${at}`));

    return {
      sender: { id: "ann" },
      oldestOpenEdit: oldest,
      edit: { ...next, number: one.edit.number, digest: new Uint8Array(32).fill(9) },
    };
  };

  return [
    runsOf(bot(1)),
    each(edit(ann, make("o", ["x"])), edit(bot(1), set("o", "x"))),
    ask,
    preview(first, other(first, 1)),
    ask,
    preview({ ...last, oldestOpenEdit: last.edit.number }, other(first, 2), other(last, 3)),
    ask,
  ];
});

const failed: ReadonlyArray<Op> = told(({ edit, end, undo }) => [
  runsOf(bot(1), bot(2)),
  each(
    edit(ann, make("o", ["x"])),
    edit(bot(1), set("o", "x", whole(1))),
    end(bot(1), 1, RunEnd.failed),
    edit(bot(1), set("o", "x", whole(2))),
    end(ann, 1, RunEnd.stopped),
    end(ann, 2, RunEnd.failed),
  ),
  reloaded,
  each(end(bot(1), 1, RunEnd.failed), undo(ann, 1), undo(ann, 2)),
]);

const strangeRequests: ReadonlyArray<Op> = told(({ edit, request, with: other, start }) => {
  const unknown = strangeField;
  const value = { name: "Work", plannedObjects: 0 };
  const run = { run: 1 };
  const both = { changes: [set("o", "x", whole(9))] };
  const byAnAgent = { id: "bot", agent: { run: 0, personId: "ann" } };

  const strange: ReadonlyArray<Proposal> = [
    request(ann, { case: "undoRun", value: run }, both),
    request(ann, { case: "endRun", value: { ...run, reason: 1 } }, both),
    request(byAnAgent, { case: "startRun", value }, both),
    other(ann, { request: { kind: { case: "unknown" }, unknown } }),
    other(ann, { request: { kind: { case: "unknown" } } }),
    other(ann, { unknown }),
    other(ann, { request: { kind: { case: "unknown" } }, ...both }),
    request(ann, { case: "endRun", value: { ...run, reason: 4 } }),
    request(ann, { case: "endRun", value: { ...run, reason: 1, unknown } }),
    request(ann, { case: "undoRun", value: { ...run, unknown } }),
    request(byAnAgent, { case: "startRun", value: { ...value, unknown } }),
    other(ann, { request: { kind: { case: "undoRun", value: run }, unknown } }),
    request(ann, { case: "undoRun", value: run }, { unknown }),
    other(ann, {}),
  ];

  return [
    runsOf(bot(1)),
    each(edit(ann, make("o", ["x"])), edit(bot(1), set("o", "x"))),
    strange.flatMap((one) => [preview(one), decide(one)]),
    each(start({ id: "bot", agent: { run: 0, personId: "bot" } })),
    each(edit(bot(4, "bot"), set("o", "x", whole(3)))),
    reloaded,
  ];
});

const fields = ["m", "n"].map((name) => ({ name, value: textOf("v") }));

const toDamage = (at: number, last: (story: Story, first: number) => ReadonlyArray<Proposal>) => {
  const story = new Story(`load${at}`);
  const id = (name: string): string => `${name}${at}`;

  return (first: number): ReadonlyArray<Proposal> => [
    story.start(bot(first)),
    story.start(bot(first + 1)),
    story.start(bot(first + 2, "ben")),
    story.edit(
      ann,
      ...["a", "b", "d", "e", "k", "s"].map((name) =>
        make(id(name), ["m", "n", "o", "p"], textOf("v")),
      ),
      ...["c", "g", "u", "v", "x", "y"].map((name) => place(id(name), id("k"), { fields })),
    ),
    story.edit(bot(first + 2, "ben"), set(id("b"), "n", whole(3))),
    story.edit(
      bot(first),
      ...["a", "b", "k"].flatMap((name) => ["m", "n"].map((field) => set(id(name), field))),
      ...["m", "n", "o", "p"].map((field) => set(id("s"), field)),
      set(id("d"), "m"),
      set(id("e"), "new"),
      ...["g", "u", "v"].map((name) => move(id(name), id("k"), "")),
      ...["x", "y"].map((name) => drop(id(name), id("k"))),
      place(id("f")),
      place(id("i")),
      place(id("w")),
    ),
    story.edit(bot(first + 1), set(id("a"), "n", whole(2)), set(id("k"), "n", whole(2))),
    story.edit(
      ben,
      set(id("k"), "m", whole(2)),
      remove(id("d")),
      move(id("c"), id("k"), id("i")),
      reorder(id("u"), "", "90"),
      drag(id("v"), "", 5),
      set(id("f"), "m"),
    ),
    story.edit(bot(first), move(id("c"), id("i"), "")),
    ...last(story, first),
  ];
};

const entriesOfAStory = 9;

type Last = (story: Story, first: number) => ReadonlyArray<Proposal>;

const withoutEffect: ReadonlySet<Damage> = new Set([
  "undo_one_byte_too_many",
  "undo_kept_held_as_changed",
]);

const named = (start: RegExp): ReadonlyArray<Damage> =>
  runDamages.filter((name) => start.test(name) && !withoutEffect.has(name));

const lastEntries: ReadonlyArray<readonly [ReadonlyArray<Damage>, Last]> = [
  [
    [...named(/^undo/), "writer_unused", "writer_missing", "no_writers", "unknown_entry"],
    ({ undo }, first) => [undo({ id: "eve" }, first)],
  ],
  [named(/^acting/), ({ end, undo }, first) => [end(ann, first + 1), undo(bot(first), first)]],
  [
    named(/^acting/),
    ({ edit, end }, first) => [end(ann, first + 1), edit(bot(first), make(`z${first}`))],
  ],
  [
    named(/^(?:acting|target|end)/),
    ({ end }, first) => [end(ann, first + 1), end(bot(first), first)],
  ],
  [
    ["target_run_missing", "target_run_of_before"],
    ({ start, undo }, first) => {
      const next = first + entriesOfAStory;

      return [start(bot(next)), start(bot(next + 1)), undo(ann, next), undo(ann, next + 1)];
    },
  ],
  [
    [...named(/^start/), "writer_unused", "no_writers"],
    ({ start }, first) => [start(bot(first + entriesOfAStory))],
  ],
  [["number_twice", "format_5", "format_7"], ({ undo }, first) => [undo(ann, first)]],
  [["number_twice", "format_5"], ({ end }, first) => [end(ann, first)]],
  [["number_twice", "format_5"], ({ start }, first) => [start(bot(first + entriesOfAStory))]],
  [["unknown_field", ...runsAsStored], ({ undo }, first) => [undo(ann, first)]],
  [["none"], ({ undo }, first) => [undo(ann, first + 1), undo(ann, first)]],
];

const damagedEntries: ReadonlyArray<Op> = (() => {
  const ops: Array<Op> = [];
  let first = 1;

  for (const [damages, last] of lastEntries) {
    for (const damage of damages) {
      const proposals = toDamage(ops.length, last)(first);
      ops.push({ tag: "load", proposals, damage, afterOff: 0 });
      const isTaken = [...runsAsStored, "none", "unknown_field"].some((one) => one === damage);
      first += isTaken ? proposals.length : 0;
    }
  }

  return [...ops, ask, reloaded];
})();

const snapshot: ReadonlyArray<Op> = [
  { tag: "part", turn: "start" },
  { tag: "part", turn: "rest" },
];

const checked: Op = { tag: "check", by: "itself", wrong: { tag: "nothing" } };
const replayed: Op = { tag: "check", by: "replay", wrong: { tag: "nothing" } };
const opened: Op = { tag: "open", misfit: "none", after: 0, landed: false };

const endOf = (personId: string): ReadonlyArray<Op> => [
  { tag: "endAccess", personId, endsRuns: true },
  stored,
];

const endedTogether: ReadonlyArray<Op> = told(({ edit, start, end, undo }) => {
  const cat = bot(3, "ann", "cat");
  const wrong = ["two_closed_at_once", "closed_together_without_an_end"] as const;

  return [
    each(
      edit(ann, make("o", ["x", "y", "z"])),
      start(bot(2)),
      start(cat),
      start(bot(4, "ben")),
      start(bot(5)),
      edit(bot(2), set("o", "x", whole(1))),
      edit(cat, set("o", "y", whole(1)), make("new")),
      edit(bot(4, "ben"), set("o", "z", whole(1))),
      edit(bot(5), set("o", "x", whole(2))),
      end(bot(5), 5),
    ),
    endOf("ann"),
    tried(edit(bot(2), set("o", "x", whole(3))), end(ann, 3), end(ann, 5)),
    each(edit(bot(4, "ben"), set("o", "z", whole(2)))),
    snapshot,
    checked,
    replayed,
    opened,
    each(undo(ben, 5)),
    wrong.map((misfit): Op => ({ tag: "open", misfit, after: 0, landed: false })),
    wrong.map((misfit): Op => ({ tag: "check", by: "itself", wrong: { tag: "misfit", misfit } })),
    opened,
    each(undo(ben, 3)),
    ask,
    snapshot,
    checked,
    opened,
    each(undo(ben, 2)),
    ask,
    reloaded,
    tried(undo(ann, 2), undo(ann, 3), undo(ann, 5)),
    each(undo(ben, 4)),
    checked,
  ];
});

const moreEndedThanKept: ReadonlyArray<Op> = told(({ edit, start, end, undo }) => {
  const first = 4;
  const last = first + mostClosedRuns;
  const runs = Array.from({ length: mostClosedRuns + 1 }, (_, at) => first + at);

  return [
    each(edit(ann, make("o", ["x", "y", "z"])), start(bot(2, "ben")), end(bot(2, "ben"), 2)),
    together(...runs.map((run) => start(bot(run)))),
    each(
      edit(bot(first), set("o", "x")),
      edit(bot(first + 1), set("o", "y")),
      edit(bot(last), set("o", "z")),
    ),
    endOf("ann"),
    tried(undo(ben, 2), undo(ben, first), edit(bot(first), set("o", "x", whole(2)))),
    snapshot,
    checked,
    opened,
    tried(undo(ben, 2), undo(ben, first), undo(ben, 9999)),
    each(undo(ben, first + 1)),
    ask,
    snapshot,
    reloaded,
    tried(undo(ann, first), undo(ann, first + 1)),
    each(undo(ben, last)),
    checked,
  ];
});

export const accessCase =
  "pass: an earlier pass blocks even a saved answer after replay and reopening";

export const runCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "pass: the first answer survives a change of rights": told(({ edit, start, undo, end }) => {
    const view = {
      canView: true,
      canEdit: false,
      canSuggest: false,
      canAdmin: false,
      canComment: false,
      canApprove: false,
      canExport: false,
    };

    const suggest = { ...view, canSuggest: true };
    const editor = { ...view, canEdit: true };
    const saved = edit(ann, make("card"));
    const denied = edit(ann, make("other"));

    return [
      together(
        { ...saved, can: editor },
        { ...saved, can: view },
        { ...denied, can: suggest },
        { ...denied, can: editor },
        { ...start(bot(2)), can: view },
        { ...start(bot(2)), can: suggest },
        { ...edit(bot(2), set("card", "x")), can: suggest },
        { ...undo(ann, 2), can: suggest },
        { ...end(ben, 2, RunEnd.stopped), can: view },
        { ...end(ann, 2, RunEnd.stopped), can: view },
      ),
      reloaded,
      decide({ ...saved, can: view }, { ...undo(ben, 2), can: editor }),
    ];
  }),
  [accessCase]: told(({ edit, start }) => {
    const can = {
      canView: true,
      canEdit: true,
      canAdmin: false,
      canApprove: false,
      canExport: false,
      canComment: false,
      canSuggest: false,
    };

    const saved = edit(ann, make("card"));
    const stale = { ...saved, can, passPosition: 0 };
    const agent = edit(bot(2), set("card", "x"));

    return [
      each(saved, start(bot(2))),
      { tag: "endAccess", personId: "ann", endsRuns: false },
      stored,
      decide(edit(ben, make("other")), stale),
      reloaded,
      decide(stale),
      each({ ...agent, can, passPosition: 3 }),
      { tag: "endAccess", personId: "ann", endsRuns: true },
      stored,
      { tag: "check", by: "itself", wrong: { tag: "nothing" } },
      { tag: "open", misfit: "none", after: 0, landed: false },
      decide({ ...agent, can, passPosition: 3 }),
      decide({ ...saved, can, passPosition: 5 }),
      decide(edit(bot(2), set("card", "x"))),
    ];
  }),
  "run: one end of access ends several of them": endedTogether,
  "run: one end of access ends more than have a record": moreEndedThanKept,
  "run: one click puts it back, and a second one hears it": mainStory,
  "run: what was there before it": whatWasThere,
  "run: it writes a field again, before and after somebody else": writtenTwice,
  "run: what comes back after another run was undone": comesBack,
  "run: somebody sets the same value again": sameValue,
  "run: others with the same agent or the same person": othersAlike,
  "run: an object that somebody deleted": deletedObject,
  "run: an object that somebody deleted in the group of the undo": deletedInTheGroup,
  "run: it created or deleted an object": createdAndDeleted,
  "run: it is undone while it is open": undoOfAnOpenRun,
  "run: ends, and what comes after them": ends,
  "run: its agent failed": failed,
  "run: nothing to put back": nothingToUndo,
  "run: a field that another undo already took away": absentAfterAnotherUndo,
  "run: an earlier writer with the same run": earlierWriterWithTheSameRun,
  "run: it writes a field that another undo gave back to it": writesItselfAfterAnotherUndo,
  "run: who may not act": mayNotAct,
  "run: a start that is sent again": startAgain,
  "run: all of it in one group": inOneGroup,
  "run: an undo and a start that are dropped": dropped,
  "run: two of them, the first one undone first": twoRuns(1, 2),
  "run: two of them, the second one undone first": twoRuns(2, 1),
  "run: two of them undone in one group, the first one first": twoInOneGroup(1, 2),
  "run: two of them undone in one group, the second one first": twoInOneGroup(2, 1),
  "run: an object that would be above its limit": objectAboveItsLimit,
  "run: what changed after an undo": whatChanged(false),
  "run: what changed after an undo that is loaded": whatChanged(true),
  "run: requests in a preview": inAPreview,
  "run: the numbers of requests in a preview": numbersInAPreview,
  "run: requests that no core knows, and changes with a request": strangeRequests,
  "run: each damage of its entries": damagedEntries,
};
