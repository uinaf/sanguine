import { frameDamages } from "./damage.ts";
import type { Damage } from "./damage.ts";
import { lastNumber, maxSize } from "./messages.ts";
import type { Author, Change, Proposal } from "./messages.ts";
import type { Op } from "./run.ts";
import {
  ann,
  ask,
  askAll,
  ben,
  bot,
  each,
  filled,
  longest,
  make,
  reloaded,
  remove,
  runsOf,
  set,
  shortNames,
  stored,
  Story,
  together,
  whole,
} from "./story.ts";
import { nothing } from "./values.ts";

type Edit = readonly [Author, ...Array<Change>];

const both = [bot(1), bot(2)];

class Told extends Story {
  readonly save = (...edits: ReadonlyArray<Edit>): ReadonlyArray<Op> =>
    each(...edits.map((edit) => this.edit(...edit)));

  readonly saveTogether = (edits: ReadonlyArray<Edit>): ReadonlyArray<Op> =>
    together(...edits.map((edit) => this.edit(...edit)));
}

const told = (tell: (story: Told) => ReadonlyArray<ReadonlyArray<Op> | Op>): ReadonlyArray<Op> =>
  tell(new Told()).flat();

const mixed: ReadonlyArray<Edit> = [
  [ann, make("o", ["a", "b", "c", "e"])],
  [bot(1), set("o", "b")],
  [ben, set("o", "c", nothing), make("p", ["z"])],
  [bot(2), set("o", "a", whole(9))],
];

const at = (savedAt: number, proposals: ReadonlyArray<Proposal>): Op => ({
  tag: "decide",
  proposals,
  savedAt,
});

const { canvasObject, entry } = maxSize;

const manyWritersAt = (over: number): ReadonlyArray<Op> =>
  told(({ save }) => {
    const all = shortNames(20);
    const sets = all.map((name) => set("o", name, whole(2)));
    const left = entry - 1024 - sets.length * (256 + 2) - 3 * canvasObject;

    return [
      runsOf(...all.map((_, at) => longest(at + 1))),
      save([ann, make("o")], ...all.map((name, at): Edit => [longest(at + 1), set("o", name)]), [
        ann,
        ...sets,
        ...["1", "2", "3"].map((id) => filled(id, canvasObject)),
        filled("4", left + over),
      ]),
      reloaded,
    ];
  });

const mostWriters: ReadonlyArray<Op> = told(({ save, saveTogether }) => {
  const ids = shortNames(32);

  const places = ids
    .flatMap((id) => shortNames(128).map((name) => [id, name] as const))
    .slice(0, 4060);

  return [
    runsOf(...places.map((_, at) => longest(at + 1))),
    save([ann, ...ids.map((id) => make(id))]),
    saveTogether(places.map(([id, name], at): Edit => [longest(at + 1), set(id, name)])),
    save([ann, ...places.map(([id, name]) => set(id, name, whole(2)))]),
    reloaded,
  ];
});

const largeObjects = (group: number): ReadonlyArray<Change> =>
  [1, 2, 3].map((part) => filled(`${group}${part}`, canvasObject));

const pagesOfWriters: ReadonlyArray<Op> = told(({ save }) => [
  runsOf(...both),
  save(...[1, 2, 3, 4, 5, 6].map((group): Edit => [bot(1 + (group % 2)), ...largeObjects(group)]), [
    ben,
    ...[1, 2, 3, 4, 5, 6].map((group) => set(`${group}2`, "a")),
  ]),
  ask,
  askAll,
  save([ann, set("11", "b"), set("63", "b")]),
  ask,
]);

const toDamage = (number: number): ReadonlyArray<Proposal> => {
  const { edit } = new Story("A", number);
  const [o, p] = [`o${number}`, `p${number}`];
  const eve = { id: "eve" };

  return [
    edit(eve, make(o, ["a", "b", "c", "d"])),
    edit(bot(1), set(o, "a"), set(o, "b"), make(p, ["x"])),
    edit(bot(2), set(o, "c")),
    edit(ben, set(o, "a"), set(o, "new"), remove(o), set(p, "x"), set(p, "x")),
  ];
};

const load = (number: number, damage: Damage, savedAt?: number): Op => ({
  tag: "load",
  proposals: toDamage(number),
  damage,
  afterOff: 0,
  ...(savedAt !== undefined && { savedAt }),
});

/** Each one is loaded into the same core, after entries of several writers. */
export const damagesOfWriters: ReadonlyArray<Damage> = [
  ...frameDamages,
  "replaced_writer_added",
  "replaced_writer_missing",
  "replaced_writer_other",
  "deleted_writer",
  "unknown_field",
  "unknown_inner_field",
];

export const frameCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "frame: the same id by hand, in two runs and for two people": told(({ save }) => [
    runsOf(...both, bot(3, "ben")),
    save(
      [{ id: "bot" }, make("o", ["a"])],
      [bot(1), set("o", "a")],
      [bot(2), set("o", "a")],
      [bot(3, "ben"), set("o", "a")],
      [bot(3, "ben"), set("o", "a", whole(2))],
      [ann, remove("o")],
    ),
    reloaded,
  ]),
  "frame: writers in the order of the first use": told(({ save }) => [
    runsOf(...both),
    save(...mixed, [ben, set("o", "b", whole(3)), set("p", "z"), remove("o"), remove("p")]),
    reloaded,
  ]),
  "frame: the author wrote some of it before": told(({ save }) => [
    runsOf(...both),
    save(...mixed, [bot(1), set("o", "e"), remove("o")]),
    reloaded,
  ]),
  "frame: one field three times in an edit": told(({ save }) => [
    runsOf(...both),
    save(...mixed, [ann, set("o", "b"), set("o", "b", whole(2)), set("o", "b", whole(3))]),
    reloaded,
  ]),
  "frame: nobody, and somebody who wrote nothing": told(({ save }) => [
    runsOf(...both),
    save(
      [ann, make("o")],
      [ben, set("o", "a", nothing)],
      [ann, set("o", "a"), set("o", "b")],
      [bot(1), set("o", "a", nothing), remove("o")],
    ),
    reloaded,
  ]),
  "frame: a new object has a field as nothing": told(({ save }) => [
    save([ann, make("o", ["a"], nothing), make("p", ["a"], nothing)], [ben, set("o", "a")]),
    ask,
    save([ben, remove("p")]),
    reloaded,
  ]),
  "frame: a deleted object whose fields came in another order": told(({ save }) => [
    runsOf(bot(1)),
    save([ann, make("o", ["c", "b"])], [ben, set("o", "b")], [bot(1), set("o", "a")]),
    save([ann, set("o", "d"), remove("o")]),
    reloaded,
  ]),
  "frame: the time of a group": told(({ edit }) => [
    at(105, [edit(ann, make("o", ["a"])), edit(ben, make("p"))]),
    stored,
    at(105, [edit(ann, make("q"))]),
    stored,
    at(100, [edit(ann, set("o", "a"))]),
    stored,
    at(lastNumber, [edit(ben, set("o", "a"))]),
    stored,
    at(1, [edit(ann, set("o", "a")), edit(ann)]),
    stored,
    reloaded,
  ]),
  "frame: a dropped group and a guess leave no writer": told(({ save, edit }) => [
    runsOf(...both, bot(3)),
    save(...mixed),
    ask,
    { tag: "decide", proposals: [edit(bot(3), set("o", "a"))] },
    { tag: "dropped", headOff: 0, answer: "forget" },
    { tag: "preview", proposals: [edit(bot(3), set("o", "a"), make("n", ["a"]))] },
    ask,
    save([ben, remove("o")]),
    ask,
    reloaded,
  ]),
  "frame: the same value again by another run": told(({ save }) => [
    runsOf(...both),
    save([bot(1), make("o", ["a"])]),
    ask,
    save([bot(2), set("o", "a", whole(0))]),
    ask,
  ]),
  "frame: an author that no change names, and a page without fields": told(({ save }) => [
    save([ann, make("o")]),
    ask,
    save([ben, remove("o")]),
    ask,
    reloaded,
  ]),
  "frame: runs of two people and two agents": told(({ save }) => [
    runsOf(bot(1), bot(2, "ben"), { id: "cat", agent: { run: 3, personId: "ann" } }),
    save(
      [bot(1), make("o", ["a"])],
      [bot(2, "ben"), set("o", "a")],
      [{ id: "cat", agent: { run: 3, personId: "ann" } }, set("o", "a")],
    ),
    reloaded,
  ]),
  "frame: each damage, loaded after good entries": [
    ...runsOf(...both),
    ...damagesOfWriters.map((damage, place) => load(1 + 10 * place, damage)),
    load(1 + 10 * damagesOfWriters.length, "none", 50),
    load(11 + 10 * damagesOfWriters.length, "none", 40),
    reloaded,
  ],
  "frame: a list of writers for each page": pagesOfWriters,
  "frame: an object with 1,013 writers is deleted": told(({ save, saveTogether }) => [
    runsOf(...shortNames(1013).map((_, at) => longest(at + 1))),
    save([ann, make("o", shortNames(1013))]),
    saveTogether(shortNames(1013).map((name, at): Edit => [longest(at + 1), set("o", name)])),
    save([ann, remove("o")]),
    reloaded,
  ]),
  "frame: many writers in an entry at the limit": manyWritersAt(0),
  "frame: many writers in an entry 1 above the limit": manyWritersAt(1),
  "frame: as many writers as an entry can have": mostWriters,
};
