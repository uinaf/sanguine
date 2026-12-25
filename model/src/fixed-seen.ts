import type { Author, Change, Proposal } from "./messages.ts";
import { lastNumber } from "./messages.ts";
import type { Op } from "./run.ts";
import {
  ann,
  ben,
  bot,
  decide,
  each,
  forget,
  make,
  preview,
  reloaded,
  remove,
  runsOf,
  set,
  stored,
  Story,
  whole,
} from "./story.ts";

const cat = (run: number): Author => bot(run, "ben", "cat");

const at = (seenUpTo: number, ...changes: ReadonlyArray<Change>): ReadonlyArray<Change> =>
  changes.map((change) => ({ ...change, seenUpTo }));

const named = (proposal: Proposal, countsIn = "h1", seenCountsTo = lastNumber): Proposal => ({
  ...proposal,
  seenCountsTo,
  edit: { ...proposal.edit, countsIn },
});

type Say = (by: Author, ...changes: ReadonlyArray<Change>) => Proposal;

const told = (
  tell: (say: Say, story: Story) => ReadonlyArray<ReadonlyArray<Op> | Op>,
): ReadonlyArray<Op> => {
  const story = new Story();

  return tell((by, ...changes) => named(story.edit(by, ...changes)), story).flat();
};

const week = (value: number, id = "card"): Change => set(id, "week", whole(value));
const title = (value: number, id = "card"): Change => set(id, "title", whole(value));

const example = told((say, { undo }) => [
  each(say(ann, make("card", ["week", "title"]))),
  each(...[bot(2), cat(3)].map((by, run) => new Story(`S${run}`).start(by))),
  each(
    say(ann, week(20)),
    say(bot(2), ...at(3, week(11))),
    say(bot(2), ...at(3, title(1))),
    say(bot(2), ...at(3, remove("card"))),
    say(bot(2), ...at(5, week(21))),
    say(bot(2), ...at(5, week(22))),
    say(cat(3), ...at(5, week(30))),
    say(bot(2), ...at(7, set("card", "color"))),
    undo(ben, 2),
    say(cat(3), ...at(8, week(30))),
    say(cat(3), ...at(8, set("card", "color"))),
    say(cat(3), ...at(8, set("card", "size"))),
    say(cat(3), ...at(8, remove("card"))),
    say(cat(3), ...at(9, set("card", "size"))),
    say(bot(2), ...at(1, week(1))),
  ),
]);

const restored = told((say, { edit }) => [
  runsOf(bot(1), cat(2)),
  each(edit(ann, make("card", ["week"]), make("other", ["week"]))),
  each(
    named(edit(bot(1), ...at(4, week(21))), "h0", 3),
    named(edit(bot(1), ...at(3, week(21, "other"))), "h0", 3),
    named(edit(bot(1), ...at(9, week(22, "other"))), "h0", 3),
    named(edit(cat(2), ...at(3, week(23, "other"))), "h0", 3),
    named(edit(bot(1), ...at(3, week(21))), "nobody knows it", 0),
    say(bot(1), ...at(5, week(21))),
  ),
]);

const newObjectAndNumbers = told((say) => [
  runsOf(bot(1), cat(2)),
  each(
    say(bot(1), ...at(99, make("own", ["week"]))),
    say(bot(1), week(1, "own"), title(1, "own")),
    say(cat(2), title(2, "own")),
    say(cat(2), set("own", "color")),
    say(ann, make("card", ["week", "title"])),
    say(ann, week(20)),
    say(bot(1), ...at(7, title(1)), ...at(6, week(12))),
    say(bot(1), ...at(6, title(1)), ...at(7, week(11))),
    say(cat(2), ...at(99, title(1))),
  ),
]);

const deletesWithoutFields = told((say) => [
  runsOf(bot(1)),
  each(
    say(ann, make("empty")),
    say(ann, make("card", ["week"])),
    say(bot(1), ...at(0, remove("card"))),
    say(bot(1), ...at(0, remove("empty"))),
  ),
]);

const addsAField = told((say, { undo }) => [
  runsOf(bot(1), cat(2)),
  each(
    say(ann, make("card", ["week"])),
    say(ann, week(20)),
    say(bot(1), ...at(0, title(1))),
    say(cat(2), ...at(0, set("card", "color"))),
    undo(ann, 1),
    say(cat(2), ...at(0, set("card", "size"))),
  ),
]);

const twoRunsOfOneAgent = told((say) => [
  runsOf(bot(1), bot(2)),
  each(
    say(ann, make("card", ["week"])),
    say(bot(2), ...at(3, week(11))),
    say(bot(1), ...at(3, week(12))),
    say(bot(1), ...at(3, remove("card"))),
    say(bot(1), ...at(4, week(12))),
  ),
]);

const sameValue = told((say) => [
  runsOf(bot(1)),
  each(
    say(ann, make("card", ["week"], whole(10))),
    say(ben, week(10)),
    say(bot(1), ...at(2, week(11))),
    say(bot(1), ...at(3, week(11))),
  ),
]);

const inOneGroup = told((say, { undo }) => [
  runsOf(bot(1), cat(2)),
  each(say(ann, make("card", ["week", "title"]))),
  decide(
    say(ann, title(1)),
    say(bot(1), ...at(3, week(11))),
    say(cat(2), ...at(4, week(12))),
    say(bot(1), ...at(4, title(2))),
  ),
  stored,
  each(say(ben, week(13)), say(cat(2), ...at(5, title(3))), undo(ann, 1)),
]);

const forgotten = told((say) => [
  runsOf(bot(1)),
  each(say(ann, make("card", ["week"]))),
  decide(say(ann, week(20))),
  forget,
  each(say(bot(1), ...at(2, week(11)))),
]);

const putBack = told((say, { undo }) => [
  runsOf(bot(1), cat(2)),
  each(
    say(ann, make("card", ["week"])),
    say(cat(2), ...at(3, week(11))),
    say(bot(1), ...at(4, week(12))),
    undo(ann, 1),
    say(cat(2), ...at(3, week(13))),
  ),
]);

const otherReasons = told((say) => [
  runsOf(bot(1)),
  each(say(ann, make("card", ["week"]), make("gone")), say(ann, week(20), remove("gone"))),
  each(
    say(bot(1), ...at(0, week(1, "gone"))),
    say(bot(1), ...at(99, week(1, "missing"))),
    say(bot(1), ...at(2, week(1, "missing")), ...at(2, week(11))),
    say(bot(1), ...at(0, make("card"))),
    say(ann, ...at(1, week(11))),
  ),
]);

const newCore = told((say, { undo }) => [
  runsOf(bot(1), cat(2)),
  each(
    say(ann, make("card", ["week"])),
    say(bot(1), ...at(3, set("card", "color"))),
    undo(ann, 1),
    say(ann, week(20)),
  ),
  reloaded,
  each(
    say(cat(2), ...at(5, week(11))),
    say(cat(2), ...at(4, set("card", "color"))),
    say(cat(2), ...at(6, week(11)), ...at(6, set("card", "color"))),
  ),
]);

const inAGuess = told((say, { edit }) => {
  const first = say(bot(1), ...at(2, week(11)));
  const second = say(bot(1), ...at(2, title(1)));
  const old = named(edit(bot(1), ...at(2, week(12))), "h0", 0);
  const own = say(bot(1), ...at(3, title(2)));

  return [
    runsOf(bot(1)),
    each(say(ann, make("card", ["week", "title"]))),
    preview(first, second),
    preview(old),
    each(say(ann, week(20))),
    preview(first, second, own),
  ];
});

export const seenCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "seen: what an agent has not seen": example,
  "seen: what an agent saw before a restore": restored,
  "seen: its own new object, and two numbers in one edit": newObjectAndNumbers,
  "seen: it deletes an object without fields": deletesWithoutFields,
  "seen: it adds a field to an object": addsAField,
  "seen: two runs of the same agent": twoRunsOfOneAgent,
  "seen: the same value again": sameValue,
  "seen: all of it in one group": inOneGroup,
  "seen: a write that was dropped": forgotten,
  "seen: its own value that an undo put back": putBack,
  "seen: other reasons, a create, and a person": otherReasons,
  "seen: by a new core": newCore,
  "seen: in a preview": inAGuess,
};
