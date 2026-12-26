import { runDamages, runsAsStored } from "./damage.ts";
import { maxCount, maxSize } from "./messages.ts";
import type { Author, Change, Proposal } from "./messages.ts";
import { openModel } from "./model.ts";
import { Run } from "./run.ts";
import type { InputOp, Op } from "./run.ts";
import { repeatedWrites } from "./generate.ts";
import { atTop } from "./placing.ts";
import { seeing, upTo } from "./seen.ts";
import {
  ann,
  ask,
  ben,
  bot,
  each,
  filled,
  forget,
  make,
  preview,
  reloaded,
  remove,
  runsOf,
  set,
  stored,
  Story,
  textOf,
  tooLarge,
  whole,
} from "./story.ts";
import { sortedIds, valueOf } from "./values.ts";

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

const week = (value: number, id = "card"): Change => set(id, "week", whole(value));
const title = (value: string, id = "card"): Change => set(id, "title", textOf(value));

const example = told(({ edit, start, undo }) => [
  each(edit(ann, make("card", ["week", "title"])), start(bot(2))),
  eachHeld(
    ["card"],
    upTo(edit(bot(2), week(11)), 2),
    edit(ann, week(20)),
    upTo(edit(bot(2), week(11)), 2),
  ),
  each(
    upTo(edit(bot(2), week(11)), 2),
    upTo(edit(bot(2), week(21), title("B")), 3),
    edit(ann, title("C")),
  ),
  eachHeld(
    ["card", "gone"],
    edit(bot(2), remove("gone")),
    edit(bot(2), make("card")),
    undo(ben, 2),
  ),
  each(undo(ben, 2)),
  ask,
  reloaded,
]);

const reasons: ReadonlyArray<ReadonlyArray<Change>> = [
  [week(1, "gone")],
  [remove("gone")],
  [make("gone")],
  [make("other")],
  [week(1, "missing")],
  [remove("missing")],
  [
    {
      ...make("new", ["x"]),
      kind: {
        case: "create",
        value: {
          objectId: "new",
          type: "t",
          ...atTop,
          fields: [
            { name: "x", value: whole(1) },
            { name: "x", value: whole(2) },
          ],
        },
      },
    },
  ],
  [set("full", "z", textOf("x".repeat(300)))],
  repeatedWrites("large", { name: "x", value: textOf("x".repeat(2000)) }, 1),
];

const canvas = ({ edit }: Story): ReadonlyArray<Op> => [
  ...runsOf(bot(1), cat(2)),
  ...each(
    edit(ann, make("card", ["week"]), make("other", ["week"]), make("gone", ["week"])),
    edit(ann, filled("full", maxSize.canvasObject - 200)),
    edit(ann, make("large", ["x"], textOf("x".repeat(2000)))),
    edit(ann, remove("gone"), week(20)),
  ),
];

const everyReason = told((story) => {
  const { edit } = story;
  const all = ["card", "other", "gone", "missing", "new", "full", "large"];

  return [
    canvas(story),
    reasons.flatMap((bad) => {
      const say = (seen: number, ...changes: ReadonlyArray<Change>): Proposal =>
        upTo(edit(bot(1), ...changes), seen);

      return [
        held(["card"], say(6, ...bad, week(1)), say(6, week(1), ...bad)),
        held(["card"], say(5, ...bad, week(1)), say(5, week(1), ...bad)),
        held(["other"], say(5, ...bad, week(1)), say(5, week(1), ...bad)),
        held([], say(6, week(1), ...bad), say(6, ...bad)),
        held(["card"], say(6, ...bad)),
        held(all, say(6, ...bad), say(5, ...bad), edit(ann, ...bad)),
      ];
    }),
  ];
});

const beforeAHold = told((story) => {
  const { edit, end } = story;
  const first = edit(bot(1), week(1, "other"));
  const strange = edit(bot(1), { ...week(1), unknown: new Uint8Array([0xa0, 0x06, 0x01]) });

  return [
    canvas(story),
    each(first),
    held(
      ["card", "other"],
      first,
      { ...first, edit: { ...first.edit, digest: new Uint8Array(32).fill(9) } },
      strange,
      edit(bot(1)),
      edit(bot(2), week(1)),
      edit(bot(9), week(1)),
    ),
    each(end(ann, 1)),
    held(["card"], edit(bot(1), week(1)), edit(cat(2), week(1))),
  ];
});

const onceRefused = told(({ edit }) => {
  const first = edit(bot(1), week(1));

  return [
    runsOf(bot(1)),
    each(edit(ann, make("card", ["week"]))),
    held(["card"], first, first),
    each(first, edit(bot(1), week(1))),
    held(["card"], first),
    preview(first, edit(bot(1), week(2))),
    reloaded,
    each(first),
  ];
});

const whoAndWhat = told(({ edit }) => [
  runsOf(bot(1), cat(2)),
  each(edit(ann, make("card", ["week"]), make("other", ["week"]), make("empty"))),
  eachHeld(
    ["card", "empty"],
    edit(ann, week(1)),
    edit(bot(1), week(1, "other")),
    edit(cat(2), week(2, "other"), week(2)),
    edit(cat(2), week(2), week(2, "other")),
    edit(cat(2), remove("card")),
    edit(cat(2), remove("other"), remove("empty")),
    edit(cat(2), set("empty", "x")),
    edit(cat(2), make("card")),
    edit(cat(2), make("new", ["week"])),
    edit(ben, remove("card"), set("empty", "x")),
    edit(cat(2), remove("card")),
  ),
  eachHeld(["new"], edit(cat(2), week(3, "new")), edit(cat(2), week(3, "other"))),
  reloaded,
]);

const inOneGroup = told(({ edit, undo }) => [
  runsOf(bot(1), cat(2)),
  each(edit(ann, make("card", ["week"]), make("other", ["week"]))),
  held(
    ["new", "own", "other"],
    edit(ann, make("new", ["week"])),
    edit(bot(1), week(1, "new")),
    edit(bot(1), make("own", ["week"]), week(2, "own"), remove("own"), make("mine")),
    edit(cat(2), make("later")),
    edit(cat(2), week(1, "other")),
    edit(cat(2), week(1)),
    edit(ann, remove("other")),
    edit(cat(2), week(1, "other")),
    undo(ben, 2),
  ),
  stored,
  ask,
  held(["own", "mine"], edit(bot(1), set("mine", "x")), edit(bot(1), make("own"))),
  reloaded,
]);

const worked = ({ edit }: Story): ReadonlyArray<Op> => [
  ...runsOf(bot(1), cat(2)),
  ...each(
    edit(ann, ...["all", "both", "gone", "lost", "free"].map((id) => make(id, ["week"]))),
    edit(
      bot(1),
      ...["all", "both", "gone", "lost", "free"].flatMap((id) => [
        week(1, id),
        title("a", id),
        set(id, "color"),
      ]),
    ),
    edit(ann, week(2, "both"), remove("gone")),
    edit(cat(2), title("b", "both"), week(3, "lost"), title("b", "lost"), set("lost", "color")),
  ),
];

const undoWhile = (ids: ReadonlyArray<string>, by: Author): ReadonlyArray<Op> =>
  told((story) => {
    const { edit, undo } = story;
    const click = undo(by, 1);

    return [
      worked(story),
      ask,
      held(ids, click),
      stored,
      ask,
      held(ids, undo(ann, 1)),
      each(undo(ben, 1)),
      reloaded,
      each(
        edit(cat(2), week(5, "all"), title("c", "both")),
        edit(ann, week(6, "all"), set("both", "color", whole(7))),
        undo(ben, 2),
      ),
      ask,
      reloaded,
    ];
  });

const everyDamage = told((story) => {
  const before = seeing(worked(story));
  const click = story.undo(ben, 1);
  const run = new Run(openModel());

  const damaged = [["both"], ["all", "both", "lost", "free", "gone"], ["free"]].flatMap((ids) =>
    runDamages.map((damage): Op => {
      const edit = { ...click.edit, clientId: `L${damage}${ids.length}${ids[0]}` };
      const heldIds = sortedIds(ids);

      return { tag: "load", proposals: [{ ...click, edit }], damage, afterOff: 0, heldIds };
    }),
  );

  for (const op of before) {
    run.plan(op, openModel()).inputs.forEach((sent) => run.send(sent));
  }

  return [
    before,
    damaged.filter((op) => run.plan(op, openModel()).inputs.some(({ isDamaged }) => isDamaged)),
  ];
});

const oneDamage = (damage: (typeof runDamages | typeof runsAsStored)[number]) =>
  told((story) => [
    worked(story),
    {
      tag: "load",
      proposals: [story.undo(ben, 1)],
      damage,
      afterOff: 0,
      heldIds: ["both", "free"],
    },
    ask,
    each(story.undo(ann, 1), story.edit(cat(2), week(9, "all"))),
    reloaded,
  ]);

const undoneKeeper = told(({ edit, undo }) => [
  runsOf(bot(1), cat(2)),
  each(edit(ann, make("card", ["week"])), edit(bot(1), week(1), title("a"))),
  held(["card"], undo(ann, 1)),
  stored,
  each(edit(cat(2), week(2))),
  ask,
  each(undo(ann, 2)),
  ask,
  reloaded,
  each(edit(ann, week(3))),
]);

const sameGroupUndo = told(({ edit, start, undo }) => [
  each(edit(ann, make("card", ["week"]), make("other", ["week"]))),
  held(
    ["other"],
    start(bot(2)),
    upTo(edit(bot(2), week(1), title("a")), 1),
    upTo(edit(bot(2), week(1, "other")), 1),
    undo(bot(2), 2),
    undo(ann, 2),
  ),
  stored,
  each(start(cat(5)), edit(cat(5), week(4), week(4, "other"))),
  held(["card"], edit(ann, week(5)), undo(cat(5), 5), edit(ben, week(6))),
  stored,
  reloaded,
]);

const dropped = told(({ edit, undo }) => {
  const click = undo(ann, 1);
  const late = edit(bot(1), week(4));

  return [
    runsOf(bot(1)),
    each(edit(ann, make("card", ["week"])), edit(bot(1), week(1))),
    held(["card"], edit(ann, set("card", "x")), late, click),
    ask,
    forget,
    each(late),
    held(["card"], click),
    tooLarge,
    held(["card"], edit(ann, set("card", "y")), edit(bot(1), week(5))),
    tooLarge,
    held(["card"], edit(bot(1), week(6))),
    each(undo(ben, 1)),
    reloaded,
  ];
});

const twoCreators = told(({ edit, undo }) => [
  runsOf(bot(1), cat(2)),
  each(edit(ann, make("card", ["week"])), edit(bot(1), week(1), make("new"))),
  held(["card", "new"], undo(ann, 1), undo(ann, 9), undo(ann, 2)),
  stored,
  held(["card"], undo(ann, 2)),
]);

const strangeIds = ["a", "A", "aa", "ab", "é", "é", "～", "𐀀", "𐀀1", "\u0000", "x".repeat(64)];

const byTheirBytes = told(({ edit, undo }) => [
  runsOf(bot(1), cat(2)),
  each(
    edit(ann, ...strangeIds.map((id) => make(id, ["week"]))),
    edit(cat(2), ...strangeIds.map((id) => week(1, id))),
  ),
  strangeIds
    .map((id) =>
      held(
        strangeIds.filter((one) => one !== id),
        ...strangeIds.map((one) => edit(bot(1), week(one === id ? 2 : 3, one))),
      ),
    )
    .flatMap((op) => [op, stored]),
  strangeIds
    .map((id) => held([id], ...strangeIds.map((one) => edit(bot(1), week(4, one)))))
    .flatMap((op) => [op, stored]),
  held(strangeIds.slice(0, 6), undo(ann, 2)),
  stored,
  reloaded,
]);

const twoWithEveryField = told(({ edit, undo }) => {
  const names = Array.from({ length: 100 }, (_, at) => `f${at}`);
  const nothing = valueOf({ case: "nothing", value: {} });

  return [
    runsOf(bot(1)),
    each(
      edit(ann, make("a", names, nothing), make("b", names, nothing)),
      edit(bot(1), ...["a", "b"].flatMap((id) => names.map((name) => set(id, name)))),
      edit(ann, ...names.filter((_, at) => at % 3 === 0).map((name) => set("a", name, nothing))),
    ),
    held(["a"], undo(ann, 1)),
    stored,
    ask,
    reloaded,
  ];
});

const mostHeld = told(({ edit, undo }) => {
  const others = Array.from({ length: maxCount.heldIds - 2 }, (_, at) => `m${at}`);
  const ids = ["a", ...others, "z"];

  return [
    runsOf(bot(1), cat(2)),
    each(
      edit(ann, make("a", ["x"]), make("z", ["x"]), make("m", ["x"])),
      edit(cat(2), set("a", "x"), set("m", "x"), set("z", "x")),
    ),
    eachHeld(
      ids,
      edit(bot(1), set("a", "y")),
      edit(bot(1), set("z", "y")),
      edit(bot(1), set("m", "y")),
      undo(ann, 2),
    ),
    { tag: "strange", what: "too_many_held_ids" },
    reloaded,
  ];
});

const inAPreview = told(({ edit, undo }) => {
  const open = [edit(bot(1), week(2)), undo(ann, 1)];

  return [
    runsOf(bot(1)),
    each(edit(ann, make("card", ["week"])), edit(bot(1), week(1))),
    held(["card"], edit(bot(1), week(3))),
    preview(...open),
    ask,
    held(["card"], ...open),
    stored,
    preview(...open),
  ];
});

const both: ReadonlyArray<string> = ["all", "both", "gone", "lost"];

export const holdCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "held: what an agent and an undo hear": example,
  "held: before and after every other reason": everyReason,
  "held: what an agent hears before it": beforeAHold,
  "held: the same edit again": onceRefused,
  "held: who changes what": whoAndWhat,
  "held: all of it in one group": inOneGroup,
  "held: an undo by a person": undoWhile(both, ben),
  "held: an undo by an agent in another run": undoWhile(both, cat(2)),
  "held: an undo by the run itself": undoWhile(both, bot(1)),
  "held: an undo of what is all held": undoWhile([...both, "free"], ann),
  "held: an undo while other objects are held": undoWhile(["card", "gone"], ann),
  "held: an undo in the group of its run": sameGroupUndo,
  "held: an undo that is refused": twoCreators,
  "held: a value of a run whose undo kept it": undoneKeeper,
  "held: a stored undo with a mistake": everyDamage,
  ...Object.fromEntries(
    runsAsStored.map((damage) => [`held: stored as it is, ${damage}`, oneDamage(damage)]),
  ),
  "held: a dropped group": dropped,
  "held: ids by their bytes": byTheirBytes,
  "held: a hundred fields": twoWithEveryField,
  "held: as many ids as the limit": mostHeld,
  "held: a preview does not know it": inAPreview,
};
