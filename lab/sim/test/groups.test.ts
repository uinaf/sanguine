import type { Change, Sender } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { type Canvas, decide, empty, sayCanvas, type Task } from "../src/canvas.ts";

const [ann, ben]: [Sender, Sender] = [{ id: "ann" }, { id: "ben" }];
const bot: Sender = { id: "bot", agent: { personId: "ben" } };

const start: Task = {
  ...{ changes: [], run: 0, countsIn: "" },
  request: { kind: { case: "startRun", value: { name: "edit 1", plannedObjects: 0 } } },
};

const at = (parentId: string, order: number) => ({ parentId, order: Uint8Array.of(order) });

const make = (objectId: string, parentId = "", order = 80, name = "week"): Change["kind"] => ({
  case: "create",
  value: {
    ...{ objectId, type: "card", place: at(parentId, order), point: { x: 0, y: 0 } },
    fields: [{ name, value: { kind: { case: "text", value: "10" } } }],
  },
});

const move = (objectId: string, from: string | undefined, to: string, order = 90, x = 640) =>
  ({
    case: "move",
    value: {
      ...{ objectId, place: at(to, order), point: { x, y: 0 } },
      ...(from !== undefined && { from: { parentId: from } }),
    },
  }) satisfies Change["kind"];

const drag = (objectId: string, parentId: string, x = 64): Change["kind"] => ({
  case: "setPoint",
  value: { objectId, from: { parentId }, point: { x, y: 0 } },
});

const order = (objectId: string, parentId: string, key: number): Change["kind"] => ({
  case: "setOrder",
  value: { objectId, from: { parentId }, order: Uint8Array.of(key) },
});

const remove = (objectId: string, parentId = ""): Change["kind"] => ({
  case: "delete",
  value: { objectId, from: { parentId } },
});

const setField = (objectId: string): Change["kind"] => ({
  case: "setField",
  value: { objectId, field: { name: "title", value: { kind: { case: "text", value: "A" } } } },
});

const work = (kinds: ReadonlyArray<Change["kind"]>, run = 0, seenUpTo = 0): Task => ({
  ...{ run, countsIn: run === 0 ? "" : "history" },
  changes: kinds.map((kind) => ({ seenUpTo, kind })),
});

function newLog(start: Canvas = empty) {
  let canvas = start;

  return {
    now: () => sayCanvas(canvas),
    says: (sender: Sender, task: Task | ReadonlyArray<Change["kind"]>): string => {
      const decision = decide(canvas, { sender, task: "changes" in task ? task : work(task) });

      if (!decision.ok) {
        return [...decision.reasons].join();
      }

      ({ canvas } = decision);

      return decision.stored.join("; ");
    },
  };
}

test("the judge follows the example of SPEC.md in which a group changes while others work with it", () => {
  const { says, now } = newLog();

  says(ann, [make("q"), make("p", "q"), make("s", "q", 90)]);
  expect(says(ann, [order("s", "q", 70)])).toBe("order s at 70, before: 90 by ann");
  expect(says(ben, [drag("s", "q")])).toBe("drag s to 64, 0, before: on 0, 0 by ann");
  expect(now()).toContain('card s in "q" at 70 by ann, on 64, 0 by ben {');
  expect(says(ann, [move("p", "q", "")])).toBe(
    'move p in "" at 90, on 640, 0, before: in "q" at 80 by ann, on 0, 0 by ann',
  );

  const before = now();

  expect(says(ben, [remove("p", "q"), remove("s", "q"), remove("q")])).toBe("moved");
  expect(now()).toBe(before);

  expect(says(ben, [remove("s", "q"), remove("q")])).toBe(
    [
      'delete s, before: card s in "q" at 70 by ann, on 64, 0 by ben { week: 10 by ann }, inside q on 0, 0',
      'delete q, before: card q in "" at 80 by ann, on 0, 0 by ann { week: 10 by ann }',
    ].join("; "),
  );
  expect(says(ann, [make("t", "q")])).toBe("parentDeleted");
  expect(says(ann, [make("r", "p"), move("p", "", "r")])).toBe("wouldLoop");
  expect(now()).not.toContain("card r");
});

test("the judge knows each reason of the tree, and the one that comes first", () => {
  const { says } = newLog();

  says(ann, [make("q"), make("p", "q"), make("r"), make("gone"), remove("gone")]);

  expect({
    "a group that has cards": says(ann, [remove("q")]),
    "a parent that nobody made": says(ann, [make("t", "nobody")]),
    "its own parent, new": says(ann, [make("t", "t")]),
    "its own parent": says(ann, [move("p", "q", "p")]),
    "a deleted parent": says(ann, [move("p", "q", "gone")]),
    "moved, before the new parent": says(ann, [move("p", "", "gone")]),
    "a card that is there, before its parent": says(ann, [make("p", "gone")]),
    "a missing card, before its place": says(ann, [drag("nobody", "q")]),
  }).toEqual({
    "a group that has cards": "hasChildren",
    "a parent that nobody made": "parentMissing",
    "its own parent, new": "parentMissing",
    "its own parent": "wouldLoop",
    "a deleted parent": "parentDeleted",
    "moved, before the new parent": "moved",
    "a card that is there, before its parent": "objectExists",
    "a missing card, before its place": "objectMissing",
  });

  expect(says(ann, [move("p", undefined, "r")]), "without the old parent").toContain("move p");
});

test("the judge lets a group and its card change places only in the right order", () => {
  const { says } = newLog();

  says(ann, [make("p"), make("q", "p")]);

  expect(says(ann, [move("p", "", "q"), move("q", "p", "")])).toBe("wouldLoop");
  expect(says(ann, [move("q", "p", ""), move("p", "", "q")])).toContain("move p");
});

test("the judge knows 64 levels, also when a whole group moves", () => {
  const { says } = newLog();
  const names = Array.from({ length: 63 }, (_, index) => `level ${index + 1}`);

  says(
    ann,
    names.map((name, index) => make(name, names[index - 1] ?? "")),
  );
  says(ann, [make("group"), make("inside", "group")]);

  expect(says(ann, [move("group", "", "level 63")])).toBe("tooDeep");
  expect(says(ann, [make("last", "level 63")])).toContain("create card last");
  expect(says(ann, [make("too much", "last")])).toBe("tooDeep");
  expect(says(ann, [move("group", "", "level 62")])).toContain("move group");
});

test("the judge lets an agent write over a place or a point only after it has seen it", () => {
  const { says } = newLog();

  says(ann, [make("q"), make("p", "q")]);
  says(bot, start);
  says(ann, [move("p", "q", "")]);

  const does = (seen: number, ...kinds: ReadonlyArray<Change["kind"]>) =>
    says(bot, work(kinds, 2, seen));

  expect(does(2, drag("p", "")), "before moved").toBe("changed");
  expect(does(2, order("p", "", 70))).toBe("changed");
  expect(does(2, move("p", "", "q"))).toBe("changed");
  expect(does(2, remove("p"))).toBe("changed");
  expect(does(3, drag("p", "q"))).toBe("moved");
  expect(does(3, drag("p", ""))).toContain("drag p");
  expect(does(3, drag("p", "", 128)), "its own drag").toContain("by bot in run 2 for ben");
  expect(
    says(ann, { ...work([]), request: { kind: { case: "undoRun", value: { run: 2 } } } }),
  ).toBe("p goes back on 640, 0 by ann");
});

const undo: Task = { ...work([]), request: { kind: { case: "undoRun", value: { run: 2 } } } };

test.each<
  [
    what: string,
    steps: ReadonlyArray<[sender: Sender, ...kinds: ReadonlyArray<Change["kind"]>]>,
    did: ReadonlyArray<string>,
  ]
>([
  [
    "a move and then its own drag",
    [
      [bot, move("p", "q", "")],
      [bot, drag("p", "")],
    ],
    ['p goes back in "q" at 80 by ann', "p goes back on 0, 0 by ann"],
  ],
  [
    "a move, and ben sets the point",
    [
      [bot, move("p", "q", "")],
      [ben, drag("p", "")],
    ],
    [
      "the place of p stays, blocked, by bot in run 2 for ben",
      "the point of p stays, changed, by ben",
    ],
  ],
  [
    "a delete, and ben deletes the parent",
    [
      [bot, remove("p", "q")],
      [ben, remove("q")],
    ],
    [
      'card p in "" at edit 1 at 90 by ben, on 0, 0 by ben { week: 10 by ann } comes back elsewhere',
    ],
  ],
  ["a new object", [[bot, make("n", "q")]], ["n goes"]],
  [
    "a new object that ben writes to",
    [
      [bot, make("n", "q")],
      [ben, setField("n")],
    ],
    ["n stays, in use, by ben"],
  ],
  [
    "a new object that ben fills",
    [
      [bot, make("n", "q")],
      [ben, move("r", "", "n")],
    ],
    ["n stays, in use, by bot in run 2 for ben"],
  ],
  [
    "a new object with an old one in it",
    [
      [bot, make("n")],
      [bot, move("p", "q", "n")],
    ],
    ["n goes", 'p goes back in "q" at 80 by ann', "p goes back on 0, 0 by ann"],
  ],
  [
    "a move, and ben moves the old parent into it",
    [
      [bot, move("p", "q", "")],
      [ben, move("q", "", "p")],
    ],
    [
      "the place of p stays, blocked, by bot in run 2 for ben",
      "the point of p stays, blocked, by bot in run 2 for ben",
    ],
  ],
])("the judge undoes %s", (_, steps, did) => {
  const { says } = newLog();

  says(ann, [make("q"), make("p", "q"), make("r", "", 90)]);
  says(bot, start);

  for (const [index, [sender, ...kinds]] of steps.entries()) {
    says(sender, work(kinds, sender === bot ? 2 : 0, index + 2));
  }

  expect(says(ben, undo)).toBe(did.join("; "));
});
