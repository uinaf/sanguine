import type { Change, Entry } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { ask, type Core } from "../src/core.ts";
import {
  brief,
  bytesOf,
  create,
  createdIn,
  createIn,
  decide,
  deleted,
  dropped,
  edit,
  entry,
  fieldSet,
  idsOf,
  type Lay,
  load,
  madeBy,
  moved,
  moveTo,
  type NamedChange,
  newCore,
  object,
  orderSet,
  pointSet,
  preview,
  readEntries,
  remove,
  set,
  setOrder,
  setPoint,
  shownObjects,
  type Spot,
  stored,
  view,
} from "./words.ts";

const zero: Spot = [0, 0];

function counted(core: Core) {
  let [head, number] = [0, 0];

  return {
    save(author: string, ...list: ReadonlyArray<Change>): { said: string; entry?: Entry } {
      number += 1;

      const output = ask(core, decide(edit(`A${number}/x`, author, list)));

      if (output.case !== "toStore") {
        const [answer] = output.case === "released" ? output.value.answers : [];

        return { said: answer?.outcome.case === "refused" ? refusal(core, number, list) : "odd" };
      }

      head += 1;
      ask(core, stored(head));

      const [saved] = readEntries(output.value.entries);

      return { said: "saved", ...(saved && { entry: saved }) };
    },
    number: () => number,
  };
}

const refusal = (core: Core, number: number, list: ReadonlyArray<Change>): string =>
  brief(core, decide(edit(`A${number}/x`, "ann", list))).replace(/^A\d+ /u, "");

test("a group changes while others work with it, as in the specification", async () => {
  const core = await newCore();
  const { save } = counted(core);

  const of = (number: number, author: string, ...list: ReadonlyArray<NamedChange>) =>
    entry(`A${number}/x`, author, list);

  expect(
    save("ann", createIn("q", "top 80"), createIn("p", "q 80"), createIn("s", "q 90")).said,
  ).toBe("saved");
  expect(save("ann", setOrder("s", "q 70")).entry).toEqual(
    of(2, "ann", orderSet("s", "70", "90", "ann")),
  );
  expect(save("bot", setPoint("s", "q", [64, 0])).entry).toEqual(
    of(3, "bot", pointSet("s", [64, 0], zero, "ann")),
  );
  expect(save("ann", moveTo("p", "q", "top 90", [640, 0])).entry).toEqual(
    of(4, "ann", moved("p", "top 90", [640, 0], ["q 80", "ann", zero, "ann"])),
  );
  expect(save("bot", remove("p", "q"), remove("s", "q"), remove("q")).said).toBe("refused moved");
  expect(idsOf(view(core, "confirmed").whole)).toEqual(["p", "q", "s"]);
  expect(save("bot", remove("s", "q"), remove("q")).entry).toEqual(
    of(
      6,
      "bot",
      deleted(object("s", {}, "card", ["q 70", "ann", [64, 0], "bot"]), ["q", zero]),
      deleted(object("q")),
    ),
  );
  expect(save("ann", createIn("t", "q 80")).said).toBe("refused parentDeleted");
  expect(save("ann", createIn("r", "p 80"), moveTo("p", "top", "r 80")).said).toBe(
    "refused wouldLoop",
  );
  expect(view(core, "confirmed").whole).toMatchObject({
    head: 5,
    objects: [object("p", {}, "card", madeBy("ann"))].map((each) => ({
      ...each,
      ...{ place: { parentId: "" }, point: { x: 640, y: 0 } },
    })),
    deletedIds: ["q", "s"],
  });
});

async function family() {
  const core = await newCore();
  const saver = counted(core);

  saver.save(
    "ann",
    ...[createIn("a", "top 10"), createIn("b", "a 20", [1, 2]), createIn("c", "b 30", [3, 4])],
    ...[createIn("d", "top 40"), createIn("gone", "a 50"), remove("gone", "a")],
  );

  return { core, ...saver };
}

test.for<[string, string, ReadonlyArray<Change>]>([
  ["a create of a deleted id in a missing parent", "objectDeleted", [createIn("gone", "none 80")]],
  ["a create of an id that exists in a deleted parent", "objectExists", [createIn("d", "gone 80")]],
  ["a create in a deleted parent", "parentDeleted", [createIn("n", "gone 80")]],
  ["a create in a missing parent", "parentMissing", [createIn("n", "none 80")]],
  ["a create in itself", "parentMissing", [createIn("n", "n 80")]],
  ["a create that is too large in a missing parent", "parentMissing", [huge("n", "none 80")]],
  ["a point of a deleted object", "objectDeleted", [setPoint("gone", "d", zero)]],
  ["a point of a missing object", "objectMissing", [setPoint("none", "d", zero)]],
  ["a point of an object that lies elsewhere", "moved", [setPoint("b", "top", zero)]],
  ["a point from a parent that is not there", "moved", [setPoint("b", "none", zero)]],
  ["an order of a deleted object", "objectDeleted", [setOrder("gone", "d 80")]],
  ["an order of a missing object", "objectMissing", [setOrder("none", "d 80")]],
  ["an order of an object that lies elsewhere", "moved", [setOrder("d", "a 80")]],
  ["a move of a deleted object", "objectDeleted", [moveTo("gone", "d", "none 80")]],
  ["a move of a missing object", "objectMissing", [moveTo("none", "d", "none 80")]],
  ["a move from elsewhere into a deleted parent", "moved", [moveTo("b", "top", "gone 80")]],
  ["a move into a deleted parent", "parentDeleted", [moveTo("b", "a", "gone 80")]],
  ["a move into a missing parent", "parentMissing", [moveTo("b", undefined, "none 80")]],
  ["a move into itself", "wouldLoop", [moveTo("b", "a", "b 80")]],
  ["a move into its child", "wouldLoop", [moveTo("b", undefined, "c 80")]],
  ["a move into the child of its child", "wouldLoop", [moveTo("a", "top", "c 80")]],
  ["a new object that moves into itself", "wouldLoop", [create("n"), moveTo("n", "top", "n 80")]],
  ["a delete of a deleted object", "objectDeleted", [remove("gone")]],
  ["a delete of a missing object", "objectMissing", [remove("none")]],
  ["a delete from elsewhere with children", "moved", [remove("b")]],
  ["a delete with children", "hasChildren", [remove("b", "a")]],
  ["a delete before its new child", "hasChildren", [createIn("n", "d 80"), remove("d")]],
  [
    "a child of an object that the edit deleted",
    "parentDeleted",
    [remove("d"), createIn("n", "d 80")],
  ],
  [
    "a swap that begins outside",
    "wouldLoop",
    [moveTo("a", "top", "b 80"), moveTo("b", "a", "top 80")],
  ],
  ["an old parent after a move", "moved", [moveTo("c", "b", "d 80"), remove("c", "b")]],
])("%s is refused with %s and changes nothing", async ([, reason, list]) => {
  const { core, save } = await family();
  const before = view(core, "confirmed").whole;
  const { head, objects, deletedIds } = before;

  expect(save("bot", ...list).said).toBe(`refused ${reason}`);
  expect(view(core, "confirmed").whole).toMatchObject({ head, objects, deletedIds });
  expect(save("bot", remove("c", "b"), remove("b", "a"), remove("a"), remove("d")).said).toBe(
    "saved",
  );
});

function huge(id: string, place: string): Change {
  const long = "t".repeat(65_536);

  return create(id, { a: long, b: long, c: long, d: long }, "card", place);
}

test("two objects change places when the inner one goes first", async () => {
  const { core, save } = await family();

  const { entry: swapped } = save(
    "bot",
    moveTo("b", "a", "top 80", [9, 9]),
    moveTo("a", undefined, "b 80", [8, 8]),
  );

  expect(swapped).toEqual(
    entry("A2/x", "bot", [
      moved("b", "top 80", [9, 9], ["a 20", "ann", [1, 2], "ann"]),
      moved("a", "b 80", [8, 8], ["top 10", "ann", zero, "ann"]),
    ]),
  );
  expect(save("ann", remove("c", "b"), remove("a", "b"), remove("b")).entry).toEqual(
    entry("A3/x", "ann", [
      deleted(object("c", {}, "card", ["b 30", "ann", [3, 4], "ann"]), ["b", [9, 9]]),
      deleted(object("a", {}, "card", ["b 80", "bot", [8, 8], "bot"]), ["b", [9, 9]]),
      deleted(object("b", {}, "card", ["top 80", "bot", [9, 9], "bot"])),
    ]),
  );
  expect(view(core, "confirmed").whole.objects.map(({ id }) => id)).toEqual(["d"]);
});

test("a point, an order key and a move name the writers of what they replaced", async () => {
  const { save } = await family();

  const { entry: saved } = save(
    "bot 7/ann",
    setPoint("b", "a", [-5, 7]),
    setOrder("b", "a ff00"),
    moveTo("b", "a", "a 20", [1, 1]),
  );

  expect(saved).toEqual(
    entry("A2/x", "bot 7/ann", [
      pointSet("b", [-5, 7], [1, 2], "ann"),
      orderSet("b", "ff00", "20", "ann"),
      moved("b", "a 20", [1, 1], ["a ff00", "bot 7/ann", [-5, 7], "bot 7/ann"]),
    ]),
  );
  expect(save("cat", setOrder("c", "b 31"), moveTo("c", "b", "b 31", [3, 4])).entry).toEqual(
    entry("A3/x", "cat", [
      orderSet("c", "31", "30", "ann"),
      moved("c", "b 31", [3, 4], ["b 31", "cat", [3, 4], "ann"]),
    ]),
  );
});

const levels = 64;
const link = (at: number): string => `l${at}`;

const chain = (name: string, from: string, length: number): Array<Change> =>
  Array.from({ length }, (_, at) =>
    createIn(`${name}${at + 1}`, `${at === 0 ? from : `${name}${at}`} 80`, [at + 1, -at]),
  );

test("level 64 is the last one, for a create and for what a moved object has inside", async () => {
  const core = await newCore();
  const { save } = counted(core);

  expect(save("ann", ...chain("l", "top", levels)).said).toBe("saved");
  expect(save("ann", createIn("n", "l64 80")).said).toBe("refused tooDeep");
  expect(save("ann", ...chain("m", "top", 10)).said).toBe("saved");
  expect(save("ann", createIn("w", "m1 80")).said).toBe("saved");
  expect(save("ann", moveTo("m1", "top", "l55 80")).said).toBe("refused tooDeep");
  expect(save("ann", moveTo("m1", "top", "l54 80")).said).toBe("saved");
  expect(save("ann", remove("m10", "m9"), createIn("o", "m9 80")).said).toBe("saved");
  expect(save("ann", createIn("n", "o 80")).said).toBe("refused tooDeep");
  expect(save("ann", remove("o", "m9"), moveTo("m1", "l54", "l55 80")).said).toBe("saved");

  const { entry: last } = save("ann", remove("l64", "l63"));
  const above = Array.from({ length: levels - 1 }, (_, at) => levels - 1 - at);

  expect(last).toEqual(
    entry("A10/x", "ann", [
      deleted(
        object("l64", {}, "card", ["l63 80", "ann", [64, -63], "ann"]),
        ...above.map((at) => [link(at), [at, 1 - at]] as const),
      ),
    ]),
  );
});

test("a point as far away as the schema allows comes back whole", async () => {
  const far = 2 ** 47 - 1;
  const core = await newCore();
  const { save } = counted(core);

  save("ann", createIn("a", `top ${"ff".repeat(64)}`, [far, -far]));
  save("ann", createIn("b", "a 00", [-far, far]));

  expect(view(core, "confirmed").whole.objects).toEqual([
    object("a", {}, "card", [`top ${"ff".repeat(64)}`, "ann", [far, -far], "ann"]),
    object("b", {}, "card", ["a 00", "ann", [-far, far], "ann"]),
  ]);
});

const c: Lay = ["b 30", "ann", [3, 4], "ann"];

test.for<[string, ReadonlyArray<NamedChange>]>([
  ["a point that it replaced", [pointSet("c", zero, [3, 5], "ann")]],
  ["a writer of the replaced point", [pointSet("c", zero, [3, 4], "bot")]],
  ["an order key that it replaced", [orderSet("c", "31", "3000", "ann")]],
  ["a writer of the replaced order key", [orderSet("c", "31", "30", "bot")]],
  ["a replaced parent", [moved("c", "a 80", zero, ["a 30", "ann", [3, 4], "ann"])]],
  ["a replaced order key of a move", [moved("c", "a 80", zero, ["b 31", "ann", [3, 4], "ann"])]],
  ["a replaced point of a move", [moved("c", "a 80", zero, ["b 30", "ann", [4, 4], "ann"])]],
  ["a writer of a replaced place", [moved("c", "a 80", zero, ["b 30", "bot", [3, 4], "ann"])]],
  [
    "a writer of a replaced point of a move",
    [moved("c", "a 80", zero, ["b 30", "ann", [3, 4], "bot"])],
  ],
  [
    "a parent of the deleted object",
    [deleted(object("c", {}, "card", ["a 30", "ann", [3, 4], "ann"]), ["b", [1, 2]], ["a", zero])],
  ],
  [
    "an order key of the deleted object",
    [deleted(object("c", {}, "card", ["b 31", "ann", [3, 4], "ann"]), ["b", [1, 2]], ["a", zero])],
  ],
  [
    "a point of the deleted object",
    [deleted(object("c", {}, "card", ["b 30", "ann", [3, 3], "ann"]), ["b", [1, 2]], ["a", zero])],
  ],
  [
    "a writer of the place of the deleted object",
    [deleted(object("c", {}, "card", ["b 30", "bot", [3, 4], "ann"]), ["b", [1, 2]], ["a", zero])],
  ],
  [
    "a writer of the point of the deleted object",
    [deleted(object("c", {}, "card", ["b 30", "ann", [3, 4], "bot"]), ["b", [1, 2]], ["a", zero])],
  ],
  ["a missing ancestor", [deleted(object("c", {}, "card", c), ["b", [1, 2]])]],
  ["no ancestors", [deleted(object("c", {}, "card", c))]],
  [
    "its ancestors in another order",
    [deleted(object("c", {}, "card", c), ["a", zero], ["b", [1, 2]])],
  ],
  [
    "another point of an ancestor",
    [deleted(object("c", {}, "card", c), ["b", [1, 2]], ["a", [0, 1]])],
  ],
  [
    "one ancestor too many",
    [deleted(object("c", {}, "card", c), ["b", [1, 2]], ["a", zero], ["d", zero])],
  ],
  [
    "a deleted parent with a child",
    [deleted(object("b", {}, "card", ["a 20", "ann", [1, 2], "ann"]), ["a", zero])],
  ],
  ["a loop", [moved("a", "c 80", zero, ["top 10", "ann", zero, "ann"])]],
  ["a missing parent", [createdIn("n", "none 80")]],
])("an entry with a wrong part, %s, does not fit, and the tree stays", async ([, list]) => {
  const { core } = await family();
  const before = view(core, "confirmed").whole;
  const good = entry("C1/z", "bot", [moved("c", "d 80", [7, 7], c)]);
  const first = entry("C1/z", "bot", [moved("d", "c 80", [6, 6], ["top 40", "ann", zero, "ann"])]);

  const guess = preview(edit("B9/x", "ann", [moveTo("d", "top", "c 80"), createIn("n", "d 80")]));

  ask(core, guess);

  const seen = shownObjects(core);

  expect(brief(core, load(1, bytesOf(first), bytesOf(entry("C2/z", "bot", list))))).toBe(
    "fault badEntry",
  );
  expect(brief(core, load(1, bytesOf(entry("C2/z", "bot", list))))).toBe("fault badEntry");
  expect(view(core, "confirmed").whole).toEqual(before);
  expect(shownObjects(core)).toEqual(seen);
  expect(brief(core, load(1, bytesOf(good)))).toBe("nothing");
  expect(
    brief(
      core,
      load(
        2,
        bytesOf(
          entry("C3/z", "bot", [
            deleted(object("c", {}, "card", ["d 80", "bot", [7, 7], "bot"]), ["d", zero]),
            deleted(object("d", {}, "card", ["top 40", "ann", zero, "ann"])),
            deleted(object("b", {}, "card", ["a 20", "ann", [1, 2], "ann"]), ["a", zero]),
          ]),
        ),
      ),
    ),
  ).toBe("nothing");
});

test("a group that is dropped takes its moves back", async () => {
  const { core, save } = await family();

  for (const reason of ["forget", "unavailable"] as const) {
    ask(core, decide(edit(`B${reason.length}/x`, "bot", [moveTo("b", "a", "d 80"), remove("a")])));
    ask(core, dropped(2, reason));
  }

  expect(save("ann", remove("a")).said).toBe("refused hasChildren");
  expect(save("ann", remove("d")).said).toBe("saved");
  expect(save("ann", remove("c", "b"), remove("b", "a"), remove("a")).said).toBe("saved");
});

const seeds = [1, 2, 3, 4, 5, 6];
const rounds = 400;
const names = Array.from({ length: 90 }, (_, at) => `o${at}`);

type Trees = { next: ReadonlyMap<string, Node>; deletedIds: ReadonlySet<string> };

type Node = { parent: string; order: string; spot: Spot };

function byHand(
  nodes: ReadonlyMap<string, Node>,
  gone: ReadonlySet<string>,
  change: Change,
): Trees & { reason: string } {
  const next = new Map(nodes);
  const deletedIds = new Set(gone);
  const { kind } = change;
  const yes = { next, deletedIds, reason: "" };
  const no = (reason: string) => ({ next: nodes, deletedIds: gone, reason });

  if (kind.case !== "create" && kind.case !== "move" && kind.case !== "delete") {
    throw new Error("the test makes no such change");
  }

  const id = kind.value.objectId;
  const old = nodes.get(id);

  const up = (from: string): Array<string> => {
    const path: Array<string> = [];

    for (let at = from; at !== ""; at = next.get(at)?.parent ?? "") {
      path.push(at);
    }

    return path;
  };

  const inside = (outer: string) => [...next.keys()].filter((each) => up(each).includes(outer));

  const fits = (parent: string): string | undefined => {
    if (parent !== "" && gone.has(parent)) {
      return "parentDeleted";
    }

    return parent === "" || nodes.has(parent) ? undefined : "parentMissing";
  };

  if (gone.has(id)) {
    return no("objectDeleted");
  }

  if (kind.case === "create" ? old !== undefined : old === undefined) {
    return no(kind.case === "create" ? "objectExists" : "objectMissing");
  }

  if (kind.case === "delete") {
    if (old?.parent !== kind.value.from.parentId) {
      return no("moved");
    }

    if (inside(id).length > 1) {
      return no("hasChildren");
    }

    next.delete(id);
    deletedIds.add(id);

    return yes;
  }

  const { place, point } = kind.value;

  if (kind.case === "move" && kind.value.from && kind.value.from.parentId !== old?.parent) {
    return no("moved");
  }

  const wrong = fits(place.parentId);

  if (wrong !== undefined) {
    return no(wrong);
  }

  if (kind.case === "move" && up(place.parentId).includes(id)) {
    return no("wouldLoop");
  }

  const order = Buffer.from(place.order).toString("hex");

  next.set(id, { parent: place.parentId, order, spot: [point.x, point.y] });

  return inside(id).some((each) => up(each).length > levels) ? no("tooDeep") : yes;
}

function seeded(seed: number): (below: number) => number {
  let state = seed;

  return (below) => {
    state = (state + 0x6d_2b_79_f5) | 0;

    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

test.for(seeds)("random trees follow the rules, seed %i", async (seed) => {
  const core = await newCore();
  const below = seeded(seed);
  const reasons = new Set<string>();
  const log: Array<Uint8Array> = [];
  let nodes: ReadonlyMap<string, Node> = new Map();
  let gone: ReadonlySet<string> = new Set();
  let head = 0;

  const nameNear = (deepest: boolean): string => {
    const all = [...nodes.keys()];
    const name = names[below(names.length)] ?? "";

    return (deepest || below(4) > 0) && all.length > 0
      ? (all[all.length - 1 - below(Math.min(all.length, 3))] ?? "")
      : name;
  };

  const parentOf = (id: string) => nodes.get(id)?.parent || "top";

  const propose = (): Change => {
    const id = names[below(names.length)] ?? "";
    const from = below(12) === 0 ? nameNear(false) : parentOf(id);
    const to = `${below(10) === 0 ? "top" : nameNear(below(3) > 0)} ${below(2) === 0 ? "80" : "81"}`;

    switch (below(8)) {
      case 0:
        return remove(id, from);
      case 1:
      case 2:
        return moveTo(id, below(2) === 0 ? undefined : from, to, [below(9), below(9)]);
      default:
        return createIn(id, to, [below(9), 0 - below(9)]);
    }
  };

  for (let round = 1; round <= rounds; round += 1) {
    const list = Array.from({ length: 1 + below(4) }, propose);
    let [next, deletedIds, reason] = [nodes, gone, ""];

    for (const change of list) {
      ({ next, deletedIds, reason } = byHand(next, deletedIds, change));

      if (reason !== "") {
        break;
      }
    }

    if (below(3) === 0) {
      ask(core, preview(edit(`P${round}/x`, "ann", Array.from({ length: 5 }, propose))));
    }

    const output = ask(core, decide(edit(`A${round}/x`, "ann", list, round)));

    if (reason === "") {
      expect(output.case, `round ${round}`).toBe("toStore");
      head += 1;

      if (below(4) === 0) {
        ask(core, dropped(head, "forget"));
        ask(core, decide(edit(`A${round}/x`, "ann", list, round)));
      }

      const released = ask(core, stored(head));

      log.push(...(released.case === "released" ? (released.value.toSend?.entries ?? []) : []));
      [nodes, gone] = [next, deletedIds];
    } else {
      reasons.add(reason);
      expect(brief(core, decide(edit(`A${round}/x`, "ann", list, round)))).toBe(
        `A${round} refused ${reason}`,
      );
    }
  }

  const { objects, deletedIds } = view(core, "confirmed").whole;

  expect(new Map(objects.map(({ id, place, point }) => [id, { ...place, ...point }]))).toEqual(
    new Map(
      [...nodes]
        .toSorted(([one], [other]) => (one < other ? -1 : 1))
        .map(
          ([
            id,
            {
              parent,
              order,
              spot: [x, y],
            },
          ]) => [id, { parentId: parent, order: Uint8Array.from(Buffer.from(order, "hex")), x, y }],
        ),
    ),
  );
  expect(deletedIds).toEqual([...gone].toSorted());
  expect([...reasons].toSorted()).toEqual(
    expect.arrayContaining(["hasChildren", "moved", "objectDeleted", "wouldLoop"]),
  );

  const later = await newCore();

  expect(brief(later, load(0, ...log))).toBe("nothing");
  expect(view(later, "confirmed").whole.objects).toEqual(objects);
});

test("a field of a moved object keeps its writer", async () => {
  const { core, save } = await family();

  save("bot", set("c", "x", 1));
  save("cat", moveTo("c", "b", "top 80", [5, 5]));
  expect(save("dan", set("c", "x", 2)).entry).toEqual(
    entry("A4/x", "dan", [fieldSet("c", "x", 2, 1, "bot")]),
  );

  const found = view(core, "confirmed").whole.objects.find(({ id }) => id === "c");

  expect(found?.placeWriter).toBe("cat");
  expect(found).toEqual(object("c", { x: [2, "dan"] }, "card", ["top 80", "cat", [5, 5], "cat"]));
});
