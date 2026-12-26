import { cutNames, misfitNames } from "./damage-parts.ts";
import { idLimit, RunEnd } from "./messages.ts";
import type { Author, Change, Proposal } from "./messages.ts";
import { drag, move, reorder } from "./placing.ts";
import { checkTurns } from "./run.ts";
import type { Op, PartTurn, Wrong } from "./run.ts";
import {
  ann,
  ask,
  askAll,
  ben,
  bot,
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
  shortNames,
  stored,
  Story,
  textOf,
  together,
  tooLarge,
  whole,
} from "./story.ts";

const part = (turn: PartTurn): Op => ({ tag: "part", turn });
const start = part("start");
const next = part("next");
const rest = part("rest");

const late: Op = { tag: "late_part" };
const opened: Op = { tag: "open", misfit: "none", after: 0, landed: false };
const check = (wrong: Wrong = { tag: "nothing" }): Op => ({ tag: "check", by: "replay", wrong });
const itself = (wrong: Wrong = { tag: "nothing" }): Op => ({ tag: "check", by: "itself", wrong });

const told = (tell: (story: Story) => ReadonlyArray<ReadonlyArray<Op> | Op>): ReadonlyArray<Op> =>
  tell(new Story()).flat();

const forBen = (id: string, run: number): Author => ({ id, agent: { run, personId: "ben" } });

const withFloor = (proposal: Proposal, oldestOpenEdit: number): Proposal => ({
  ...proposal,
  oldestOpenEdit,
});

const everything = ({ edit, start: begin, end, undo }: Story): ReadonlyArray<Op> => {
  const other = new Story("B");
  const refused = new Story("R");

  return [
    ...each(edit(ann, make("card", ["week", "title"], whole(10))), edit(ann, make("note"))),
    ...each(...[bot(3), bot(4), bot(5), bot(6)].map((run) => begin(run))),
    ...each(
      edit(bot(3), set("card", "week", whole(11)), set("note", "new")),
      edit(bot(4), set("card", "title", whole(12)), set("card", "color")),
      edit(bot(5), make("made", ["x"]), make("gone", ["x"])),
      edit(bot(6), set("note", "text", textOf("a")), set("note", "x")),
      edit(ben, remove("gone")),
      edit(ben, make("lost"), remove("lost")),
      end(ann, 4),
      undo(ben, 6),
    ),
    ...each(other.edit(ben, set("card", "size")), withFloor(other.edit(ben, set("note", "b")), 2)),
    ...each(edit(ben, drag("card", "", 5)), edit(ben, reorder("note", "", "70"))),
    ...each(refused.edit(ann, set("missing", "x"))),
    ...each(...[18, 19, 20].map((run) => begin(forBen("cat", run))), begin(forBen("bot", 21))),
    ...each(end(ben, 20, RunEnd.stopped), undo(ben, 21)),
    ...["ben", "zoe"].flatMap((person) => [endAccess(person), stored]),
  ];
};

const example = told(({ edit }) => {
  const [first, second, third] = [
    edit(ann, make("card", ["x"])),
    edit(ann, make("note")),
    edit(ann, set("none", "x")),
  ];

  return [
    each(first, second, third),
    start,
    each(edit(ann, set("card", "x", whole(5)), remove("note"))),
    rest,
    next,
    { tag: "open", misfit: "one_missing", after: 1, landed: false },
    each(first, second, third),
    check(),
    check({ tag: "behind" }),
  ];
});

const large = 200_000;
const ids = ["b", "d", "f", "h", "j"];

const small = (id: string, value = 1): Change => set(id, "x", whole(value));

const largeCanvas = (story: Story): ReadonlyArray<Op> => [
  ...each(...ids.map((id) => story.edit(ann, filled(id, large)))),
  ...each(...ids.map((id) => story.edit(ben, make(`${id}0`, ["x", "y"])))),
];

const whileItGoesOn = told((story) => {
  const { edit, start: begin, end, undo } = story;
  const late = new Story("L");
  const none = new Story("R");

  return [
    largeCanvas(story),
    start,
    each(edit(ann, small("b0", 7)), edit(ann, small("d", 7)), edit(ben, small("j0", 7))),
    each(edit(ann, small("d", 8)), edit(ann, set("d", "a"))),
    next,
    each(edit(ann, remove("f")), edit(ann, remove("b"))),
    each(edit(ann, make("e", ["x"])), edit(ann, make("0")), edit(ann, make("z"))),
    each(edit(ann, make("ee")), edit(ann, remove("ee")), edit(ann, remove("e"))),
    next,
    each(late.edit(ann, small("h0"))),
    each(none.edit(ann, small("missing"))),
    each(begin(bot(26)), edit(bot(26), small("h0", 9), set("j", "new"))),
    each(undo(ann, 26), begin(bot(29)), end(ann, 29)),
    next,
    each(withFloor(late.edit(ann, small("j0", 10)), 2)),
    preview(edit(ann, small("j", 11))),
    next,
    decide(edit(ann, small("j", 12), remove("j0"))),
    rest,
    stored,
    rest,
    start,
    preview(edit(ann, small("d0", 13))),
    rest,
    check(),
    opened,
    ask,
  ];
});

const theRestChanges = told((story) => {
  const { edit, undo, end } = story;

  return [
    everything(story),
    each(...ids.map((id) => edit(ann, filled(id, large)))),
    start,
    each(edit(bot(3), set("card", "title", whole(30)), set("card", "week", whole(31)))),
    each(edit(bot(5), remove("made"))),
    each(end(ann, 5), undo(ann, 4), undo(ann, 3)),
    each(withFloor(edit(ann, set("note", "z")), 9)),
    rest,
    start,
    decide(edit(ann, set("j", "x"))),
    next,
    late,
    forget,
    late,
    next,
    decide(edit(ann, set("j", "x"))),
    start,
    rest,
    tooLarge,
    preview(edit(ann, set("j", "x", whole(3)))),
    start,
    rest,
  ];
});

const outOfTurn = told((story) => {
  const { edit } = story;

  return [
    next,
    part("stopped"),
    largeCanvas(story),
    next,
    start,
    each(edit(ann, set("j", "x"))),
    start,
    each(edit(ann, set("j", "x", whole(2)))),
    next,
    part("skipped"),
    next,
    start,
    next,
    part("stopped"),
    part("stopped"),
    next,
    start,
    { tag: "strange", what: "empty" },
    next,
    { tag: "read", copy: "confirmed", turn: "started_again" },
    next,
    askAll,
    itself(),
    rest,
    start,
    reloaded,
    next,
  ];
});

const deletedInTwo = told(({ edit }) => {
  const long = Array.from({ length: 6000 }, (_, at) => String(at).padStart(idLimit, "d"));

  const groups = Array.from({ length: 6 }, (_, at) => {
    const some = long.slice(at * 1000, (at + 1) * 1000);

    return [edit(ann, ...some.map((id) => make(id))), edit(ann, ...some.map((id) => remove(id)))];
  });

  return [
    together(...groups.flat()),
    start,
    each(edit(ann, make("a"), remove("a"))),
    rest,
    check(),
  ];
});

const numbersInTwo: ReadonlyArray<Op> = told(() => {
  const other = new Story("B");
  const late = new Story("A", 6501);

  return [
    { tag: "log", first: 1, count: 6500 },
    each(other.edit(ann, set("o", "y"))),
    start,
    next,
    each(withFloor(late.edit(ann, set("o", "x")), 6000)),
    rest,
    check(),
    opened,
    start,
    rest,
  ];
});

const runInTwo = told(({ edit, start: begin, undo }) => {
  const names = shortNames(200).slice(1);
  const texts = ["a", "b", "c"];
  const long = textOf("x".repeat(60_000));
  const cards = Array.from({ length: 6 }, (_, at) => `card ${at}`);

  return [
    each(...cards.map((id) => edit(ann, make(id, texts, long)))),
    each(begin(bot(7)), begin(bot(8))),
    each(
      ...cards.map((id) => edit(bot(7), ...texts.map((name) => set(id, name)))),
      ...cards.map((id) => edit(bot(8), ...names.map((name) => set(id, name)))),
    ),
    start,
    each(edit(bot(8), set("card 5", "z")), undo(ann, 7)),
    rest,
    check(),
    opened,
    each(undo(ann, 7), undo(ann, 8)),
    check(),
  ];
});

const beginnings = told((story) => [
  start,
  ask,
  late,
  ask,
  opened,
  check(),
  check({ tag: "behind" }),
  each(new Story("R").edit(ann, set("missing", "x"))),
  start,
  opened,
  each(story.edit(ann, make("card"))),
  start,
  check(),
  { tag: "open", misfit: "none", after: 1, landed: false },
]);

const goesOn = told((story) => {
  const { edit, undo, start: begin } = story;
  const before = everything(story);
  const probes = new Story("P");

  return [
    before,
    opened,
    ask,
    before.filter(({ tag }) => tag === "decide" || tag === "stored"),
    ask,
    each(
      probes.edit(bot(3), set("card", "color")),
      probes.edit(bot(4), set("card", "color")),
      probes.edit(bot(5), set("card", "color")),
      undo(ann, 6),
      undo(ann, 5),
      undo(ann, 3),
      undo(ann, 4),
      begin(bot(30)),
      edit(ann, make("gone")),
    ),
    { tag: "open", misfit: "none", after: 2, landed: false },
    decide(edit(ann, set("card", "week", whole(1)))),
    { tag: "open", misfit: "none", after: 1, landed: true },
    decide(edit(ann, set("card", "week", whole(2)))),
    { tag: "open", misfit: "none", after: 0, landed: false },
    check(),
  ];
});

const fourLarge = (story: Story): ReadonlyArray<Op> => [
  ...everything(story),
  ...each(...ids.map((id) => story.edit(ann, filled(id, large)))),
];

const wrongOnes = told((story) => [
  fourLarge(story),
  each(story.start(bot(1))),
  misfitNames.map((misfit): Op => ({ tag: "open", misfit, after: 0, landed: false })),
  misfitNames.map((misfit) => check({ tag: "misfit", misfit })),
  check({ tag: "behind" }),
  checkTurns.map((turn) => check({ tag: "turn", turn })),
  decide(story.edit(ann, set("card", "week"))),
  itself(),
  checkTurns.map((turn) => itself({ tag: "turn", turn })),
  stored,
]);

const recordMisfits = misfitNames.filter((name) => /^(?:earlier|home|only|deleted)_/.test(name));

const wrongRecords = told(({ edit, start: begin }) => {
  const names = ["b", "c", "d", "e", "f"];
  const [run, x] = [bot(1), whole(1)];

  return [
    each(
      begin(run),
      edit(ann, make("a"), ...names.map((name) => make(name, ["x", "y"]))),
      edit(run, move("b", "", "a"), move("c", "", "a"), move("d", "", "a"), set("e", "x", x)),
      edit(ben, reorder("c", "a", "70"), drag("d", "a", 3)),
      edit(run, reorder("c", "a", "60"), drag("d", "a", 4)),
      edit(run, remove("f"), make("g")),
    ),
    recordMisfits.map((misfit): Op => ({ tag: "open", misfit, after: 0, landed: false })),
    recordMisfits.map((misfit) => check({ tag: "misfit", misfit })),
    opened,
    ask,
  ];
});

const otherCuts = told((story) => {
  const { edit } = story;

  return [
    everything(story),
    cutNames.map((cut) => check({ tag: "cut", cut })),
    cutNames.map((cut): Op => ({ tag: "open", misfit: "none", cut, after: 0, landed: false })),
    ask,
    start,
    rest,
    each(story.undo(ann, 3), edit(ann, set("card", "week"))),
    cutNames.map((cut) => itself({ tag: "cut", cut })),
  ];
});

const wrongOnesOfNothing = told(({ edit }) => [
  misfitNames.map((misfit) => check({ tag: "misfit", misfit })),
  each(edit(ann, make("card", ["x"]))),
  [0, 1].flatMap((after) =>
    misfitNames.map((misfit): Op => ({ tag: "open", misfit, after, landed: false })),
  ),
]);

const thingsInAll = 420;

const eachThing = told((story) => [
  everything(story),
  Array.from({ length: thingsInAll }, (_, at) => check({ tag: "other", at })),
]);

export const partCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "snapshot: what it holds": example,
  "snapshot: edits while it goes on": whileItGoesOn,
  "snapshot: all that is not an object changes": theRestChanges,
  "snapshot: parts out of turn": outOfTurn,
  "snapshot: deleted ids on two parts": deletedInTwo,
  "snapshot: a client on two parts": numbersInTwo,
  "snapshot: a run on two parts": runInTwo,
  "snapshot: of nothing": beginnings,
  "snapshot: a core from it goes on": goesOn,
  "snapshot: other cuts": otherCuts,
  "snapshot: wrong ones": wrongOnes,
  "snapshot: wrong records of a run": wrongRecords,
  "snapshot: wrong ones of nothing": wrongOnesOfNothing,
  "snapshot: each thing is another one": eachThing,
};
