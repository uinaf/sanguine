import { maxSize } from "./messages.ts";
import type { Change, Proposal } from "./messages.ts";
import type { Op } from "./run.ts";
import {
  ann,
  bot,
  decide,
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
} from "./story.ts";
import { nothing } from "./values.ts";
import { mostWork } from "./work.ts";

const full = maxSize.canvasObject;
const ofDelete = 1024 + 2 * full;
const fitting = Math.floor(mostWork / ofDelete);

const names = (count: number): ReadonlyArray<string> =>
  Array.from({ length: count }, (_, at) => `c${at}`);

const inThrees = (changes: ReadonlyArray<Change>): ReadonlyArray<ReadonlyArray<Change>> =>
  Array.from({ length: Math.ceil(changes.length / 3) }, (_, at) =>
    changes.slice(3 * at, 3 * at + 3),
  );

const cards = (story: Story, ...changes: ReadonlyArray<Change>): ReadonlyArray<Op> => {
  const edits = inThrees(changes).map((some) => story.edit(ann, ...some));

  return [edits.slice(0, 8), edits.slice(8)]
    .filter(({ length }) => length > 0)
    .flatMap((some) => [decide(...some), stored]);
};

const large = (story: Story, count: number, size: number = full): ReadonlyArray<Op> =>
  cards(story, ...names(count).map((id) => filled(id, size)));

const roomy = full - 512;

const rest = decide();

const told = (tell: (story: Story) => ReadonlyArray<ReadonlyArray<Op> | Op>): ReadonlyArray<Op> =>
  tell(new Story()).flat();

const deletes = ({ edit }: Story, count: number, from = 0): ReadonlyArray<Proposal> =>
  names(from + count)
    .slice(from)
    .map((id) => edit(ann, remove(id)));

const upToTheEnd = (size: number, more: ReadonlyArray<Change>, last: Change): ReadonlyArray<Op> =>
  told((story) => [
    cards(story, ...names(fitting).map((id) => filled(id, full)), filled("last", size), ...more),
    decide(
      ...deletes(story, fitting),
      story.edit(ann, remove("last")),
      story.edit(ann, last),
      story.edit(ann, make("after")),
    ),
    stored,
    rest,
    stored,
  ]);

const left = mostWork - fitting * ofDelete - 1024;

const nextOpens = (over: number): ReadonlyArray<Op> => {
  const size = 200_000;

  return upToTheEnd(size, [filled("next", left - 2 * size + over)], remove("next"));
};

const nextOpensNothing = (over: number): ReadonlyArray<Op> =>
  upToTheEnd(Math.floor(left / 2) + over, [], make("next"));

const everyCard = (count: number): ReadonlyArray<Change> =>
  names(count).map((id) => set(id, "new", nothing));

const tooMany = Math.floor(mostWork / full) + 2;

const inARun = (tell: (story: Story) => ReadonlyArray<ReadonlyArray<Op> | Op>): ReadonlyArray<Op> =>
  told((story) => [runsOf(bot(1)), large(story, tooMany, roomy), tell(story)].flat());

export const groupCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "group: the largest cards deleted, one in each edit, and the pages send all again after a stop":
    told((story) => {
      const all = deletes(story, fitting + 4);

      return [large(story, fitting + 4), decide(...all), stored, reloaded, decide(...all), stored];
    }),
  "group: long texts made short": told((story) => {
    const ids = names(28);

    return [
      large(story, ids.length),
      decide(...ids.map((id) => story.edit(ann, set(id, "a", textOf("x"))))),
      stored,
      rest,
      stored,
    ];
  }),
  "group: one edit that is too much alone": told((story) => {
    const { edit } = story;

    return [
      large(story, tooMany, roomy),
      decide(edit(ann, make("a")), edit(ann, ...everyCard(tooMany)), edit(ann, make("b"))),
      stored,
      rest,
      stored,
      rest,
      stored,
    ];
  }),
  "group: the objects of the last edit fill the work": nextOpens(0),
  "group: the objects of the last edit are 1 above": nextOpens(1),
  "group: an entry fills the work, and the next edit opens nothing": nextOpensNothing(0),
  "group: an entry is 2 above, and the next edit opens nothing": nextOpensNothing(1),
  "group: only refused edits": told((story) => [
    large(story, tooMany),
    decide(
      ...names(tooMany).map((id) => story.edit(ann, remove(id, "elsewhere"))),
      story.edit(ann, make("a")),
    ),
    rest,
    stored,
  ]),
  "group: a refused edit counts like a saved one": told((story) => [
    large(story, fitting + 2),
    decide(
      ...names(2).map((id) => story.edit(ann, remove(id, "elsewhere"))),
      ...deletes(story, fitting, 2),
    ),
    stored,
    rest,
    stored,
  ]),
  "group: each object counts once": told((story) => [
    large(story, 12),
    decide(
      ...names(12).flatMap((id) => [
        story.edit(ann, set(id, "x"), set(id, "y")),
        story.edit(ann, remove(id)),
      ]),
    ),
    stored,
  ]),
  "group: an object that the group made counts only in entries": told((story) => [
    decide(
      ...inThrees(names(12).map((id) => filled(id, full))).map((some) => story.edit(ann, ...some)),
      ...deletes(story, 12),
    ),
    stored,
  ]),
  "group: a preview goes on where a group ends": told((story) => {
    const all = [...deletes(story, fitting + 3), story.edit(ann, make("note"))];

    return [large(story, fitting + 3), preview(...all), decide(...all), stored, preview(...all)];
  }),
  "group: dropped after its early end": told((story) => [
    large(story, fitting + 3),
    decide(...deletes(story, fitting + 3)),
    forget,
    rest,
    tooLarge,
    rest,
    stored,
  ]),
  "group: somebody holds the card before the edit of an agent comes again": told((story) => [
    runsOf(bot(1)),
    large(story, fitting + 2),
    decide(...deletes(story, fitting + 1), story.edit(bot(1), set(`c${fitting + 1}`, "x"))),
    stored,
    { tag: "decide", proposals: [], heldIds: [`c${fitting + 1}`] },
  ]),
  "group: an undo that opens too much, and a second one that opens nothing": inARun(
    ({ edit, undo }) => [
      decide(edit(bot(1), ...everyCard(tooMany))),
      stored,
      decide(edit(ann, make("a")), undo(ann, 1), edit(ann, make("b"))),
      stored,
      rest,
      stored,
      rest,
      stored,
      decide(edit(ann, make("c")), undo(ann, 1), edit(ann, make("d"))),
      stored,
    ],
  ),
  "group: an undo counts once": told((story) => {
    const { edit, undo } = story;

    return [
      runsOf(bot(1)),
      large(story, fitting + 5),
      ...names(5).flatMap((id) => [decide(edit(bot(1), remove(id))), stored]),
      decide(undo(ann, 1), ...deletes(story, fitting, 5), edit(ann, make("a"))),
      stored,
      rest,
      stored,
    ];
  }),
  "group: an undo whose entry would be too much": told((story) => {
    const { edit, undo } = story;
    const all = deletes(story, fitting, 15);

    return [
      runsOf(bot(1)),
      large(story, fitting + 15),
      ...names(15).flatMap((id) => [decide(edit(bot(1), remove(id))), stored]),
      decide(...all, undo(ann, 1), edit(ann, make("a"))),
      stored,
      rest,
      stored,
    ];
  }),
};
