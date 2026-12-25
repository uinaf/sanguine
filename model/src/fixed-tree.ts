import type { Damage } from "./damage.ts";
import { treeDamages } from "./damage-tree.ts";
import { filled, Story, told } from "./fixed-frame.ts";
import type { Edit } from "./fixed-frame.ts";
import { idLimit, maxLevels, maxSize } from "./messages.ts";
import type { Author, Change, Proposal, Value } from "./messages.ts";
import { drag, farPoint, longestKey, make, move, remove, reorder } from "./placing.ts";
import { writers0 } from "./raw.ts";
import type { Op } from "./run.ts";
import { nothing, valueOf } from "./values.ts";

const ann: Author = { id: "ann" };
const ben: Author = { id: "ben" };
const cat: Author = { id: "cat" };
const dan: Author = { id: "dan" };
const eve: Author = { id: "eve" };
const fay: Author = { id: "fay" };
const gus: Author = { id: "gus" };
const bot: Author = { id: "bot", agent: { run: 7, personId: "ann" } };

const stored: Op = { tag: "stored", headOff: 0 };
const forget: Op = { tag: "dropped", headOff: 0, answer: "forget" };
const reloaded: Op = { tag: "restart", landed: false, chunk: 0 };
const ask: Op = { tag: "changes", after: "own", isLost: false };

const decide = (...proposals: ReadonlyArray<Proposal>): Op => ({ tag: "decide", proposals });
const preview = (...proposals: ReadonlyArray<Proposal>): Op => ({ tag: "preview", proposals });

const load = (proposals: ReadonlyArray<Proposal>, damage: Damage = "none"): Op => ({
  tag: "load",
  proposals,
  damage,
  afterOff: 0,
});

const whole = (value: number): Value => valueOf({ case: "whole", value });

const set = (objectId: string, name = "x", value = whole(1)): Change => ({
  kind: { case: "setField", value: { objectId, field: { name, value } } },
});

const twice = (objectId: string, parentId = ""): Change =>
  make(objectId, parentId, {
    fields: [
      { name: "x", value: nothing },
      { name: "x", value: nothing },
    ],
  });

const at = (x: number, y = 0) => ({ point: { x, y } });

const deepest = maxLevels.canvasObject;

const numbers = (from: number, to: number): ReadonlyArray<number> =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

const chain = (name: string, levels: number, parentId = ""): ReadonlyArray<Change> =>
  numbers(1, levels).map((level) =>
    make(`${name}${level}`, level === 1 ? parentId : `${name}${level - 1}`),
  );

const hexOf = (order: Uint8Array): string => Buffer.from(order).toString("hex");

const saved = (...edits: ReadonlyArray<Edit>): ReadonlyArray<Op> =>
  told(({ save }) => [save(...edits), reloaded]);

const small: Edit = [ann, make("q"), make("p", "q"), make("a", "p"), make("s")];

const longId = "p".repeat(idLimit);
const odd = (name: string): string => ` A${name}e\u0301 `;
const { canvasObject } = maxSize;

const asManyAsFit = (
  before: ReadonlyArray<Change>,
  most: number,
  change: (index: number) => Change,
): ReadonlyArray<Op> =>
  saved(
    [ann, ...before],
    [ben, ...numbers(1, most + 1).map(change)],
    [ben, ...numbers(1, most).map(change)],
  );

const toDamage = (number: number): ReadonlyArray<Proposal> => {
  const { edit } = new Story(number);
  const id = (name: string): string => `${name}${number}`;
  const [g, p, c, d, q] = [id("g"), id("p"), id("c"), id("d"), id("q")];

  return [
    edit(
      ann,
      ...[make(g, "", at(3, 4)), make(p, g, at(5)), make(c, p), make(d, g), make(q, "", at(7, 8))],
    ),
    edit(ben, drag(c, p, 9), drag(d, g, 1), drag(q, "", 7, 8), set(c), set(p)),
    edit(cat, reorder(c, p, "70"), reorder(d, g, "70"), reorder(p, g, "70"), drag(p, g, 6)),
    edit(
      dan,
      ...[drag(d, g, 2), reorder(d, g, "60"), make(id("n"), g), move(q, "", g, at(1, 1))],
      ...[drag(d, g, 3), reorder(d, g, "50"), move(q, g, g), remove(id("n"), g), make(id("m"), g)],
      ...[remove(c, p), remove(p, g)],
    ),
  ];
};

const toMisplace = (number: number): ReadonlyArray<ReadonlyArray<Proposal>> => {
  const id = (name: string): string => `${name}${number}`;
  const [outer, inner, other, gone] = [id("outer"), id("inner"), id("other"), id("gone")];

  return [
    [drag(inner, id("m"), 1), move(outer, null, "")],
    [drag(id(`l${deepest - 1}-`), id(`l${deepest - 2}-`), 1), move(outer, null, "")],
    [remove(gone), move(outer, null, "")],
  ].map((changes, index) => {
    const { edit } = new Story(number + 10 * index);

    const before = [
      ...[make(other), make(outer, other), make(id("m"), outer), make(inner, id("m")), make(gone)],
      ...numbers(1, deepest - 1).map((level) =>
        make(id(`l${level}-`), level === 1 ? "" : id(`l${level - 1}-`)),
      ),
    ];

    const renamed = (change: Change): Change => rename(change, `r${index}`);

    return [edit(ann, ...before.map(renamed)), edit(ben, ...changes.map(renamed))];
  });
};

const rename = (change: Change, start: string): Change => {
  const { kind } = change;
  const named = (id: string): string => (id === "" ? "" : `${start}${id}`);

  switch (kind.case) {
    case "create": {
      const place = { ...kind.value.place, parentId: named(kind.value.place.parentId) };

      return {
        kind: {
          case: "create",
          value: { ...kind.value, objectId: named(kind.value.objectId), place },
        },
      };
    }

    case "move": {
      const place = { ...kind.value.place, parentId: named(kind.value.place.parentId) };

      return {
        kind: {
          case: "move",
          value: { ...kind.value, objectId: named(kind.value.objectId), place },
        },
      };
    }

    case "setPoint": {
      const from = { parentId: named(kind.value.from.parentId) };

      return {
        kind: {
          case: "setPoint",
          value: { ...kind.value, objectId: named(kind.value.objectId), from },
        },
      };
    }

    case "delete": {
      const from = { parentId: named(kind.value.from.parentId) };

      return { kind: { case: "delete", value: { objectId: named(kind.value.objectId), from } } };
    }

    case "setField":
    case "setOrder":
    case "unknown":
      return change;
  }
};

/** Each damage is loaded into the same core, which refuses it, and then the entries that are right. */
export const damagesOfTrees: ReadonlyArray<Damage> = [
  ...treeDamages.filter((kind) => kind !== "moved_into_the_one_before"),
  ...writers0,
];

export const treeCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "tree: create at the top and in a parent": saved(
    [ann, make("p", "", { hex: "8001", ...at(64, -64) })],
    [ben, make("a", "p", { hex: "40", ...at(1, 2) })],
    [ben, make("b", "never")],
    [ben, make("b", "b")],
    [ben, make("a", "never")],
    [ben, make("b", "a")],
  ),
  "tree: move changes place and point": saved(
    small,
    [ben, move("s", "", "q", { hex: "70", ...at(5, 6) })],
    [cat, move("s", "q", "q", { hex: "60", ...at(7, 8) })],
    [dan, move("s", "q", "", { hex: "60", ...at(9, 8) })],
    [eve, move("s", "", "", { hex: "60", ...at(9, 8) })],
    [fay, set("s")],
    [bot, move("p", null, "s"), set("a")],
  ),
  "tree: a move inside the same parent": saved(
    small,
    [ben, move("p", "q", "q", { hex: "70" })],
    [cat, move("p", "q", "q", { hex: "70", ...at(5, 6) })],
    [dan, move("p", null, "q", { hex: "70", ...at(5, 6) })],
    [eve, move("s", "", "", { hex: "70" }), move("s", "", "", { hex: "70", ...at(1) })],
    [fay, drag("p", "q", 1), reorder("p", "q", "71"), drag("s", "", 2)],
  ),
  "tree: a drag and a new order leave each other alone": saved(
    small,
    [ben, drag("p", "q", 3, 4)],
    [cat, reorder("p", "q", "90")],
    [dan, drag("p", "q", 5, 4)],
    [eve, reorder("p", "q", "9000")],
    [fay, drag("p", "q", 5, 4)],
    [bot, reorder("p", "q", "9000")],
    [ann, drag("s", "", 1), reorder("s", "", "10")],
  ),
  "tree: a parent and its child in one edit": saved(
    [ann, make("a", "p"), make("p")],
    [ann, make("p"), make("a", "p"), make("b", "a")],
    [ben, make("r", "p"), move("b", "a", "r"), move("a", "p", "r")],
    [ben, move("b", "r", "new"), make("new")],
  ),
  "tree: a parent that is deleted": saved(
    small,
    [ben, move("a", "p", ""), remove("p", "q")],
    [ann, make("n", "p")],
    [ann, move("s", "", "p")],
    [ann, move("p", "q", "")],
    [ann, drag("p", "q", 1)],
    [ann, reorder("p", "q", "70")],
    [ann, remove("p", "q")],
    [ann, set("p")],
    [ann, make("p")],
    [ann, remove("s"), make("n", "s")],
    [ann, remove("s"), make("s")],
    [ann, make("n", "s")],
  ),
  "tree: into itself, a child and a grandchild": saved(
    small,
    [ben, move("q", "", "q")],
    [ben, move("q", "", "p")],
    [ben, move("q", "", "a")],
    [ben, move("p", "q", "a")],
    [ben, make("b", "a"), move("q", "", "b")],
    [ben, move("a", "p", "q")],
    [ben, move("p", "q", "a")],
  ),
  "tree: two moves that are right alone": saved(
    [ann, make("p"), make("q")],
    [ann, move("p", "", "q")],
    [ben, move("q", "", "p")],
  ),
  "tree: parent and child change places": saved(
    small,
    [ben, move("q", "", "p"), move("p", "q", "")],
    [ben, move("p", "q", ""), move("q", "", "p")],
  ),
  "tree: delete a parent": saved(
    small,
    [ben, remove("p", "q")],
    [ben, remove("p", "q"), remove("a", "p")],
    [ben, remove("a", "p"), remove("p", "q")],
    [ben, remove("q")],
  ),
  "tree: a parent that was emptied": saved(
    small,
    [ben, move("a", "p", ""), make("x", "a")],
    [ben, remove("p", "q")],
    [ben, make("in q", "q"), set("none")],
    [ben, remove("q")],
    [cat, move("x", "a", "s"), remove("a")],
  ),
  "tree: delete from an old screen": saved(
    small,
    [ben, move("a", "p", "q")],
    [cat, remove("a", "p")],
    [cat, remove("a", "")],
    [ben, move("s", "", "q")],
    [cat, remove("s")],
    [ben, move("p", "q", "")],
    [cat, remove("p", "q")],
    [cat, remove("p", "")],
    [cat, remove("a", "q")],
  ),
  "tree: drag and order from an old screen": saved(
    small,
    [ben, move("a", "p", "q"), move("s", "", "q")],
    [cat, drag("a", "p", 1)],
    [cat, reorder("a", "p", "70")],
    [cat, drag("s", "", 1)],
    [cat, reorder("s", "", "70")],
    [cat, drag("a", "q", 1), reorder("a", "q", "70")],
    [cat, drag("s", "q", 1), reorder("s", "q", "70")],
  ),
  "tree: from on a move": saved(
    small,
    [ben, move("a", "p", "q")],
    [cat, move("a", "p", "")],
    [cat, move("a", "p", "p")],
    [cat, move("a", "", "s")],
    [cat, move("a", "q", "q", { hex: "11", ...at(2) })],
    [cat, move("a", null, "s")],
    [cat, move("s", "q", "q")],
  ),
  "tree: from sees the changes before it in the edit": saved(
    small,
    [ben, move("a", "p", "q"), move("a", "p", "")],
    [ben, move("a", "p", "q"), drag("a", "p", 1)],
    [ben, move("a", "p", "q"), reorder("a", "p", "70")],
    [ben, move("a", "p", "q"), remove("a", "p")],
    [ben, move("a", "p", "q"), drag("a", "q", 1), reorder("a", "q", "70"), move("a", "q", "")],
  ),
  "tree: several reasons fit": saved(
    [ann, ...chain("c", deepest), make("s"), make("in s", "s"), make("gone")],
    [ann, remove("gone")],
    [ben, move("s", "c1", "never")],
    [ben, move("s", "c1", "gone")],
    [ben, move("s", "c1", "in s")],
    [ben, move("s", "c1", `c${deepest}`)],
    [ben, remove("s", "c1")],
    [ben, drag("gone", "never", 1)],
    [ben, reorder("never", "c1", "70")],
    [ben, move("gone", "c1", "never")],
    [ben, move("c1", "", `c${deepest}`)],
    [ben, twice("n", `c${deepest}`)],
    [ben, twice("n", "never")],
    [ben, twice("s", "never")],
    [ben, twice("n", "s")],
    [ben, make("gone", "never")],
  ),
  "tree: the deepest level, and 1 more": saved(
    [ann, ...chain("c", deepest)],
    [ben, make("n", `c${deepest}`)],
    [ben, make("n", `c${deepest - 1}`), make("m")],
    [ben, move("m", "", `c${deepest}`)],
    [ben, move("m", "", `c${deepest - 1}`)],
    [ben, make("g"), make("h", "g")],
    [ben, move("g", "", `c${deepest - 1}`)],
    [ben, move("g", "", `c${deepest - 2}`)],
    [ben, make("k"), make("l", "k"), move("k", "", `c${deepest - 1}`)],
    [cat, remove(`c${deepest}`, `c${deepest - 1}`)],
    [cat, ...chain("d", deepest + 1)],
  ),
  "tree: order keys of each kind": saved(
    [ann, make("a", "", { hex: hexOf(longestKey) })],
    [ann, make("b", "", { hex: hexOf(longestKey) })],
    [ann, make("c", "", { hex: `${"ff".repeat(63)}fe` })],
    [
      ann,
      make("d", "", { hex: "00" }),
      make("e", "", { hex: "0500" }),
      make("f", "", { hex: "05" }),
    ],
    [ben, reorder("a", "", "05"), reorder("b", "", "8000"), move("c", "", "a", { hex: "00" })],
    [ben, reorder("d", "", hexOf(longestKey)), move("e", "", "a", { hex: "00" })],
    [ben, make("far", "", { point: farPoint }), drag("a", "", farPoint.y, farPoint.x)],
  ),
  "tree: an object at its limit moves": told(({ save }) => [
    save(
      [ann, make(longId), filled("full", canvasObject)],
      [ben, move("full", "", longId, { hex: hexOf(longestKey), point: farPoint })],
      [ben, reorder("full", longId, hexOf(longestKey)), drag("full", longId, 1)],
      [ben, filled("over", canvasObject + 1)],
      [ben, set("full", "new", nothing)],
    ),
    reloaded,
  ]),
  "tree: as many moves as an entry holds, and 1 more": asManyAsFit(
    [make("a"), make("b")],
    1362,
    (n) => move("a", null, n % 2 === 0 ? "" : "b"),
  ),
  "tree: as many orders as an entry holds, and 1 more": asManyAsFit([make("a")], 2042, () =>
    reorder("a", "", "70"),
  ),
  "tree: as many deletes on the deepest level as an entry holds, and 1 more": told(({ save }) => {
    const parent = `c${deepest - 1}`;
    const ids = numbers(1, 63).map((n) => `x${n}`);
    const removes = ids.map((id) => remove(id, parent));

    return [
      save(
        [ann, ...chain("c", deepest - 1), ...ids.map((id) => make(id, parent))],
        [ben, ...removes],
        [ben, ...removes.slice(1)],
      ),
      reloaded,
    ];
  }),
  "tree: a refused edit leaves nothing": saved(
    small,
    [ben, move("a", "p", "s"), set("none")],
    [ben, make("n", "a"), set("none")],
    [ben, remove("a", "p"), set("none")],
    [ben, drag("a", "p", 1), reorder("a", "p", "70"), set("none")],
    [ben, remove("a", "p"), remove("p", "q"), remove("s"), make("n")],
  ),
  "tree: what an entry stores": saved(
    [ann, make("g", "", at(1, 2)), make("p", "g", at(3, 4)), make("a", "p", at(5, 6))],
    [ben, move("a", "p", "g", at(7)), move("a", "g", "p", { hex: "20", ...at(8) })],
    [cat, set("a")],
    [dan, drag("p", "g", 9, 9), drag("g", "", 10, 11), remove("a", "p")],
    [eve, reorder("p", "g", "30"), remove("p", "g")],
  ),
  "tree: each damage of a place, loaded after good entries": [
    ...damagesOfTrees.map((damage, index) => load(toDamage(1 + 10 * index), damage)),
    ...toMisplace(1001).map((proposals) => load(proposals, "moved_into_the_one_before")),
    load(toDamage(2001)),
    ...toMisplace(3001).map((proposals) => load(proposals)),
    reloaded,
  ],
  "tree: a group with cards moves": told(({ save }) => [
    save(small, [ann, make("card 1", "a"), make("card 2", "a")]),
    ask,
    save([ben, move("a", "p", "s")]),
    ask,
    save([ben, drag("a", "s", 1)]),
    ask,
    save([ben, reorder("a", "s", "70")]),
    ask,
  ]),
  "tree: a deep move is dropped, then another": told(({ save, edit }) => [
    save([ann, ...chain("c", deepest - 1), make("s"), make("t"), make("u", "t")]),
    decide(edit(ben, move("s", "", `c${deepest - 1}`))),
    forget,
    decide(edit(ben, move("t", "", "s"), move("c1", "", ""))),
    stored,
    decide(edit(ben, move("s", "", `c${deepest - 3}`))),
    stored,
    decide(edit(ben, remove("s", `c${deepest - 3}`))),
    decide(edit(ben, move("t", "s", ""), remove("s", `c${deepest - 3}`))),
    stored,
    reloaded,
  ]),
  "tree: a bad entry after a move that was right": told(({ save, edit }) => [
    save(small),
    load([edit(ben, move("a", "p", "s")), edit(ben, set("s"))], "cut_short"),
    save([cat, move("s", "", "a")], [cat, remove("p", "q")], [cat, drag("a", "p", 2)]),
    reloaded,
  ]),
  "tree: a guess on a group that is gone": told(({ save, edit }) => {
    const guesses = [
      edit(ben, drag("a", "p", 1)),
      edit(ben, make("n", "p")),
      edit(ben, make("m", "n")),
      edit(ben, make("k")),
      edit(ben, move("s", "", "a")),
      edit(ben, move("q", "", "a")),
      edit(ben, move("p", "", "s")),
      edit(ben, remove("q")),
      edit(ben, ...chain("c", deepest + 1)),
      edit(ben, move("s", null, "never")),
    ];

    return [
      save(small),
      ask,
      preview(...guesses),
      ask,
      save([cat, remove("a", "p"), remove("p", "q")]),
      preview(...guesses),
      ask,
      decide(...guesses),
      stored,
      ask,
      reloaded,
    ];
  }),
  "tree: each property by somebody else": told(({ save }) => {
    const cards = ["a", "b", "c"];

    return [
      save(
        [ann, ...cards.map((id) => make(id)), make("p")],
        ...cards.flatMap((id): ReadonlyArray<Edit> => [
          [ben, set(id)],
          [cat, reorder(id, "", "70")],
          [dan, drag(id, "", 1)],
        ]),
      ),
      ask,
      save([eve, drag("a", "", 2), reorder("a", "", "60")]),
      ask,
      save([fay, move("a", "", "p")]),
      ask,
      save([bot, remove("a", "p")]),
      ask,
      save([fay, move("b", "", "p")]),
      ask,
      save([bot, remove("c")]),
      ask,
      reloaded,
    ];
  }),
  "tree: ids that other rules would change": told(({ save, edit }) => {
    const [p, q, n] = [odd("p"), odd("q"), odd("n")];
    const [a, b, c, d] = [odd("a"), odd("b"), odd("c"), odd("d")];

    const guesses = [
      edit(ben, make(n, p)),
      edit(ben, drag(a, p, 1)),
      edit(ben, reorder(b, p, "70")),
      edit(ben, move(c, p, q)),
      edit(ben, remove(d, p)),
    ];

    return [
      save([ann, make(p), make(q), ...[a, b, c, d].map((id) => make(id, p))]),
      ask,
      preview(...guesses),
      ask,
      decide(...guesses),
      stored,
      ask,
      reloaded,
    ];
  }),
  "tree: an entry with eight writers": saved(
    [ann, ...["a", "b", "c", "d", "e", "f"].map((id) => make(id))],
    [ben, drag("a", "", 1)],
    [cat, reorder("b", "", "70")],
    [dan, drag("c", "", 1)],
    [eve, reorder("d", "", "70"), reorder("f", "", "70")],
    [fay, reorder("e", "", "70")],
    [gus, drag("e", "", 1)],
    [
      bot,
      ...[drag("a", "", 2), reorder("b", "", "60"), drag("c", "", 2), reorder("d", "", "60")],
      ...[move("e", "", "a"), move("f", "", "a")],
    ],
  ),
  "tree: objects without fields": told(({ save, edit }) => [
    save([ann, make("a"), make("b", "a")]),
    ask,
    preview(edit(ben, make("n", "b"), drag("a", "", 1))),
    ask,
    decide(edit(ben, reorder("b", "a", "70"))),
    ask,
    stored,
    ask,
    save([cat, remove("b", "a")]),
    ask,
    reloaded,
  ]),
};
