import type { Author, Change, Proposal } from "./messages.ts";
import { drag, make as putIn, move, reorder } from "./placing.ts";
import type { Op } from "./run.ts";
import {
  ann,
  ben,
  bot,
  decide,
  each,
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

/** The same change, but its writer means another type. */
export const as = (type: string, change: Change): Change => {
  const { kind } = change;

  switch (kind.case) {
    case "create":
      return { ...change, kind: { ...kind, value: { ...kind.value, type } } };
    case "setField":
      return { ...change, kind: { ...kind, value: { ...kind.value, type } } };
    case "setPoint":
      return { ...change, kind: { ...kind, value: { ...kind.value, type } } };
    case "setOrder":
      return { ...change, kind: { ...kind, value: { ...kind.value, type } } };
    case "move":
      return { ...change, kind: { ...kind, value: { ...kind.value, type } } };
    case "delete":
      return { ...change, kind: { ...kind, value: { ...kind.value, type } } };
    case "unknown":
      return change;
  }
};

const at = (seenUpTo: number, ...changes: ReadonlyArray<Change>): ReadonlyArray<Change> =>
  changes.map((change) => ({ ...change, seenUpTo }));

const byPeople = (
  tell: (say: (by: Author, ...changes: ReadonlyArray<Change>) => Proposal) => ReadonlyArray<Op>,
): ReadonlyArray<Op> => tell(new Story().edit);

const twoCards = [
  as("card", make("card", ["week"])),
  as("list", make("list")),
  as("card", putIn("inside", "list")),
];

const eachKind = byPeople((say) =>
  each(
    say(ann, ...twoCards),
    say(ben, as("list", set("card", "week"))),
    say(ben, as("list", drag("card", "", 64))),
    say(ben, as("list", reorder("card", "", "70"))),
    say(ben, as("list", move("card", "", "list"))),
    say(ben, as("list", remove("card"))),
    say(ben, as("card", set("card", "week"))),
    say(ben, as("card", drag("card", "", 64))),
    say(ben, as("card", reorder("card", "", "70"))),
    say(ben, as("card", move("card", "", "list"))),
    say(ben, as("card", remove("card", "list"))),
  ),
);

const byteForByte = byPeople((say) =>
  each(
    say(ann, as("caf\u00e9", make("one"))),
    say(ann, as("cafe\u0301", make("two"))),
    say(ben, as("cafe\u0301", set("one", "x"))),
    say(ben, as("caf\u00e9", set("one", "x"))),
    say(ben, as("Caf\u00e9", set("one", "x"))),
    say(ben, as("caf\u00e9 ", set("one", "x"))),
    say(ben, as("caf", set("one", "x"))),
    say(ben, as("caf\u00e9", set("two", "x"))),
    say(ben, as("cafe\u0301", set("two", "x"))),
  ),
);

const otherReasonsFirst = byPeople((say) =>
  each(
    say(ann, ...twoCards, make("gone")),
    say(ann, remove("gone")),
    say(ben, as("list", set("gone", "x"))),
    say(ben, as("list", set("never", "x"))),
    say(ben, as("card", remove("list"))),
    say(ben, as("list", remove("list"))),
    say(ben, as("list", drag("inside", "", 64))),
    say(ben, as("card", drag("inside", "", 64))),
    say(ben, as("list", move("card", "", "gone"))),
    say(ben, as("card", move("card", "", "gone"))),
    say(ben, as("card", move("list", "", "inside"))),
    say(ben, as("list", move("list", "", "inside"))),
  ),
);

const parentIsNotCompared = byPeople((say) =>
  each(
    say(ann, ...twoCards),
    say(ben, as("card", putIn("new", "card"))),
    say(ben, as("card", move("inside", "list", "card"))),
    say(ben, as("card", drag("inside", "card", 64))),
  ),
);

const allOrNothing = byPeople((say) =>
  each(
    say(ann, ...twoCards),
    say(ben, as("card", make("new")), as("card", set("new", "x")), as("list", set("card", "week"))),
    say(ben, as("card", make("new")), as("list", set("new", "x"))),
    say(ben, as("card", set("card", "week", whole(5))), as("card", remove("list"))),
    say(ben, as("card", make("new")), as("card", set("new", "x")), as("card", set("card", "week"))),
    say(ben, as("list", make("again")), as("list", remove("again")), as("card", set("again", "x"))),
  ),
);

const agents = byPeople((say) => [
  ...runsOf(bot(1)),
  ...each(
    say(ann, ...twoCards),
    say(ann, as("card", set("card", "week", whole(2)))),
    say(bot(1), ...at(2, as("list", set("card", "week")))),
    say(bot(1), ...at(3, as("list", set("card", "week")))),
    say(bot(1), ...at(3, as("card", set("card", "week")))),
    say(bot(1), ...at(4, as("no such type", make("own")))),
    say(bot(1), ...at(0, as("no such type", set("own", "x")))),
    say(bot(1), ...at(0, as("card", set("own", "x")))),
  ),
]);

const sameAnswer = byPeople((say) => {
  const wrong = say(ben, as("list", set("card", "week")));
  const guess = say(ben, as("list", remove("card")));

  return [
    ...each(say(ann, ...twoCards), wrong, wrong),
    preview(wrong, guess),
    decide(guess, say(ann, as("card", remove("card"))), wrong),
    stored,
    reloaded,
    ...each(wrong, guess),
  ];
});

const released = (x: number, lands: boolean): ReadonlyArray<Op> => {
  const { edit, start, undo } = new Story();
  const agent = bot(2);

  const before = each(
    edit(ann, make("card", ["x", "y"], whole(1))),
    start(agent),
    edit(agent, ...at(2, set("card", "x", whole(2)), set("card", "y", whole(2)))),
  );

  const older = edit(ann, set("card", "y", whole(5)));
  const waiting = undo(ann, 2);

  return [
    ...before,
    ...each(edit(ann, set("card", "x", whole(x))), ...(lands ? [older] : []), waiting),
  ];
};

export const typeCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "types: an undo waits, the older change lands": released(3, true),
  "types: an undo waits, the person drops the older change": released(3, false),
  "types: an undo waits, the person writes the same value": released(2, false),
  "types: each kind of change with a wrong and the right one": eachKind,
  "types: byte for byte": byteForByte,
  "types: after deleted and missing, before moved and the new place": otherReasonsFirst,
  "types: the type of a parent is not compared": parentIsNotCompared,
  "types: one wrong type refuses the whole edit": allOrNothing,
  "types: what an agent has not seen comes first": agents,
  "types: the same answer again, in a guess and by a new core": sameAnswer,
};
