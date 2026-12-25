import { frameDamages } from "./damage.ts";
import type { Damage } from "./damage.ts";
import { objectSize } from "./document.ts";
import { idLimit, lastNumber, maxSize } from "./messages.ts";
import type { Author, Change, Field, Proposal, Value } from "./messages.ts";
import type { InputOp, Op } from "./run.ts";
import { nothing, valueOf } from "./values.ts";
import { atTop, remove } from "./placing.ts";

const ann: Author = { id: "ann" };
const ben: Author = { id: "ben" };

const bot = (run: number, personId = "ann"): Author => ({ id: "bot", agent: { run, personId } });

const longest = (run: number): Author => ({
  id: "x".repeat(idLimit),
  agent: { run: lastNumber - run, personId: "y".repeat(idLimit) },
});

const whole = (value: number): Value => valueOf({ case: "whole", value });

const make = (objectId: string, names: ReadonlyArray<string> = [], value = whole(0)): Change => ({
  kind: {
    case: "create",
    value: { objectId, type: "t", ...atTop, fields: names.map((name): Field => ({ name, value })) },
  },
});

const set = (objectId: string, name: string, value = whole(1)): Change => ({
  kind: { case: "setField", value: { objectId, field: { name, value } } },
});

const stored: InputOp = { tag: "stored", headOff: 0 };
const reloaded: Op = { tag: "restart", landed: false, chunk: 0 };
const ask: Op = { tag: "changes", after: "own", isLost: false };
const askAll: Op = { tag: "changes", after: "zero", isLost: false };

export type Edit = readonly [Author, ...Array<Change>];

export class Story {
  #number: number;

  constructor(first = 1) {
    this.#number = first;
  }

  readonly edit = (author: Author, ...changes: ReadonlyArray<Change>): Proposal => {
    const number = this.#number;
    this.#number += 1;
    const digest = new Uint8Array(32).with(30, number >>> 8).with(31, number & 255);

    return { author, oldestOpenEdit: 1, edit: { clientId: "A", number, digest, changes } };
  };

  readonly save = (...edits: ReadonlyArray<Edit>): ReadonlyArray<Op> =>
    edits.flatMap(([author, ...changes]) => [
      { tag: "decide", proposals: [this.edit(author, ...changes)] } as const,
      stored,
    ]);

  readonly saveTogether = (edits: ReadonlyArray<Edit>): ReadonlyArray<Op> => {
    const groups = Array.from({ length: Math.ceil(edits.length / 256) }, (_, at) =>
      edits.slice(256 * at, 256 * (at + 1)),
    );

    return groups.flatMap((group) => [
      { tag: "decide", proposals: group.map((edit) => this.edit(...edit)) } as const,
      stored,
    ]);
  };
}

export const told = (
  tell: (story: Story) => ReadonlyArray<ReadonlyArray<Op> | Op>,
): ReadonlyArray<Op> => tell(new Story()).flat();

const mixed: ReadonlyArray<Edit> = [
  [ann, make("o", ["a", "b", "c", "e"])],
  [bot(7), set("o", "b")],
  [ben, set("o", "c", nothing), make("p", ["z"])],
  [bot(8), set("o", "a", whole(9))],
];

const at = (savedAt: number, proposals: ReadonlyArray<Proposal>): Op => ({
  tag: "decide",
  proposals,
  savedAt,
});

const names = (count: number): ReadonlyArray<string> =>
  Array.from({ length: count }, (_, code) => String.fromCodePoint(code));

export const filled = (objectId: string, size: number): Change => {
  const fields = ["a", "b", "c", "d"];
  const left = size - objectSize({ id: objectId, type: "t", fields: fieldsOf(fields) });
  const share = Math.floor(left / fields.length);

  const value = {
    objectId,
    type: "t",
    ...atTop,
    fields: fields.map((name, index) => {
      const length = index === 0 ? left - 3 * share : share;

      return { name, value: valueOf({ case: "text", value: "x".repeat(length) }) };
    }),
  };

  return { kind: { case: "create", value } };
};

const fieldsOf = (all: ReadonlyArray<string>): ReadonlyArray<Field> =>
  all.map((name) => ({ name, value: nothing }));

const { canvasObject, entry } = maxSize;

const manyWritersAt = (over: number): ReadonlyArray<Op> =>
  told(({ save }) => {
    const all = names(20);
    const sets = all.map((name) => set("o", name, whole(2)));
    const left = entry - 1024 - sets.length * (256 + 2) - 3 * canvasObject;

    return [
      save([ann, make("o")], ...all.map((name, run): Edit => [longest(run), set("o", name)]), [
        ann,
        ...sets,
        ...["1", "2", "3"].map((id) => filled(id, canvasObject)),
        filled("4", left + over),
      ]),
      reloaded,
    ];
  });

const mostWriters: ReadonlyArray<Op> = told(({ save, saveTogether }) => {
  const ids = names(32);
  const places = ids.flatMap((id) => names(128).map((name) => [id, name] as const)).slice(0, 4060);

  return [
    save([ann, ...ids.map((id) => make(id))]),
    saveTogether(places.map(([id, name], run): Edit => [longest(run), set(id, name)])),
    save([ann, ...places.map(([id, name]) => set(id, name, whole(2)))]),
    reloaded,
  ];
});

const largeObjects = (group: number): ReadonlyArray<Change> =>
  [1, 2, 3].map((part) => filled(`${group}${part}`, canvasObject));

const pagesOfWriters: ReadonlyArray<Op> = told(({ save }) => [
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
  const { edit } = new Story(number);
  const [o, p] = [`o${number}`, `p${number}`];
  const eve = { id: "eve" };

  return [
    edit(eve, make(o, ["a", "b", "c", "d"])),
    edit(bot(7), set(o, "a"), set(o, "b"), make(p, ["x"])),
    edit(bot(8), set(o, "c")),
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
    save(
      [{ id: "bot" }, make("o", ["a"])],
      [bot(7), set("o", "a")],
      [bot(8), set("o", "a")],
      [bot(8, "ben"), set("o", "a")],
      [bot(8, "ben"), set("o", "a", whole(2))],
      [ann, remove("o")],
    ),
    reloaded,
  ]),
  "frame: writers in the order of the first use": told(({ save }) => [
    save(...mixed, [ben, set("o", "b", whole(3)), set("p", "z"), remove("o"), remove("p")]),
    reloaded,
  ]),
  "frame: the author wrote some of it before": told(({ save }) => [
    save(...mixed, [bot(7), set("o", "e"), remove("o")]),
    reloaded,
  ]),
  "frame: one field three times in an edit": told(({ save }) => [
    save(...mixed, [ann, set("o", "b"), set("o", "b", whole(2)), set("o", "b", whole(3))]),
    reloaded,
  ]),
  "frame: nobody, and somebody who wrote nothing": told(({ save }) => [
    save(
      [ann, make("o")],
      [ben, set("o", "a", nothing)],
      [ann, set("o", "a"), set("o", "b")],
      [bot(7), set("o", "a", nothing), remove("o")],
    ),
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
    save(...mixed),
    ask,
    { tag: "decide", proposals: [edit(bot(9), set("o", "a"))] },
    { tag: "dropped", headOff: 0, answer: "forget" },
    { tag: "preview", proposals: [edit(bot(9), set("o", "a"), make("n", ["a"]))] },
    ask,
    save([ben, remove("o")]),
    ask,
    reloaded,
  ]),
  "frame: the same value again by another run": told(({ save }) => [
    save([bot(7), make("o", ["a"])]),
    ask,
    save([bot(8), set("o", "a", whole(0))]),
    ask,
  ]),
  "frame: an author that no change names, and a page without objects": told(({ save }) => [
    save([ann, make("o")]),
    ask,
    save([ben, remove("o")]),
    ask,
    reloaded,
  ]),
  "frame: one run number for two people and two agents": told(({ save }) => [
    save(
      [bot(7), make("o", ["a"])],
      [bot(7, "ben"), set("o", "a")],
      [{ id: "cat", agent: { run: 7, personId: "ann" } }, set("o", "a")],
    ),
    reloaded,
  ]),
  "frame: each damage, loaded after good entries": [
    ...damagesOfWriters.map((damage, place) => load(1 + 10 * place, damage)),
    load(1 + 10 * damagesOfWriters.length, "none", 50),
    load(11 + 10 * damagesOfWriters.length, "none", 40),
    reloaded,
  ],
  "frame: a list of writers for each page": pagesOfWriters,
  "frame: an object with 1,013 writers is deleted": told(({ save, saveTogether }) => [
    save([ann, make("o", names(1013))]),
    saveTogether(names(1013).map((name, run): Edit => [longest(run), set("o", name)])),
    save([ann, remove("o")]),
    reloaded,
  ]),
  "frame: many writers in an entry at the limit": manyWritersAt(0),
  "frame: many writers in an entry 1 above the limit": manyWritersAt(1),
  "frame: as many writers as an entry can have": mostWriters,
};
