import { readFileSync } from "node:fs";

import { decodeEntry, type Entry, KeptReason, maxItems, maxSize } from "@sanguine.build/proto/v1";
import { is, string } from "valibot";
import { expect, test } from "vite-plus/test";

import type { Proposal } from "../gen/core.ts";
import { ask, type Core } from "../src/core.ts";
import {
  asks,
  brief,
  bytesOf,
  changes,
  create,
  created,
  decide,
  decideWhile,
  deleted,
  dropped,
  edit,
  ended,
  endRun,
  entry,
  entryOf,
  fieldSet,
  goneLine,
  lineWith,
  line,
  load,
  loadPart,
  move,
  moved,
  type NamedChange,
  type NamedLine,
  newCore,
  object,
  plain,
  pointSet,
  preview,
  remove,
  say,
  seenUpTo,
  set,
  shown,
  started,
  startRun,
  stored,
  takeAll,
  tell,
  undone,
  undoRun,
  view,
} from "./words.ts";

function save(core: Core, head: number, asked: Proposal): Entry | string {
  const said = tell(core, decide(asked));

  if (is(string(), said)) {
    throw new Error(said);
  }

  if ("answers" in said) {
    return said.answers.join();
  }

  if (!("toStore" in said)) {
    throw new Error("the core gave no entry");
  }

  tell(core, stored(head + 1));

  return said.toStore[0] ?? "no entry";
}

async function newLog(...entries: ReadonlyArray<Entry>) {
  const core = await newCore();
  const log: Array<Entry> = [...entries];

  expect(tell(core, load(0, ...log.map(bytesOf)))).toBe("nothing");

  return {
    core,
    log,
    save: (asked: Proposal, seen = log.length): Entry | string => {
      const made = save(core, log.length, seenUpTo(seen, asked));

      if (!is(string(), made)) {
        log.push(made);
      }

      return made;
    },
  };
}

const objectsOf = (core: Core) => view(core, "confirmed").whole.objects;

const cardOf = (core: Core): Record<string, string> =>
  Object.fromEntries(
    objectsOf(core)
      .filter(({ id }) => id === "card")
      .flatMap(({ fields }) =>
        fields.map(({ name, value, writer }) => [name, `${String(plain(value))} by ${writer}`]),
      ),
  );

const weeks = (names: ReadonlyArray<string>, week: number) =>
  names.map((name) => set(name, "week", week));

const setWeeks = (ids: ReadonlyArray<string>, week: number, old: number, writer: string) =>
  ids.map((id): NamedChange => fieldSet(id, "week", week, old, writer));

const cards = ["card 1", "card 2", "card 3"];

test("one click puts a run back, as in the specification", async () => {
  const { core, log, save } = await newLog(
    ...cards.map((card, at) => entry(`S${at + 1}/s`, "ann", [created(card, { week: 10 })])),
  );

  expect(save(asks("A1/a", "planner for ann", startRun("Move by a week", 3)))).toEqual(
    started("A1/a", "planner 4/ann", "Move by a week", 3),
  );
  expect(save(edit("A2/b", "planner 4/ann", weeks(cards, 11)))).toEqual(
    entry("A2/b", "planner 4/ann", setWeeks(cards, 11, 10, "ann")),
  );
  expect(save(edit("B1/a", "ann", [set("card 3", "week", 20)]))).toEqual(
    entry("B1/a", "ann", [fieldSet("card 3", "week", 20, 11, "planner 4/ann")]),
  );
  expect(save(asks("C1/a", "ben", undoRun(4)))).toEqual(
    undone(
      "C1/a",
      "ben",
      4,
      line("card 1", { week: [10, "ann"] }),
      line("card 2", { week: [10, "ann"] }),
      line("card 3", {}, { week: "ann" }),
    ),
  );
  expect(answerOf(save(asks("B2/b", "ann", undoRun(4))))).toBe("B2 undone at 7");
  expect(answerOf(save(edit("A3/c", "planner 4/ann", [set("card 1", "week", 12)])))).toBe(
    "A3 refused runEnded",
  );
  expect(answerOf(save(asks("A4/d", "planner 4/ann", undoRun(4))))).toBe("A4 undone at 7");

  const next = await newLog(...log);

  expect(next.save(asks("C1/a", "ben", undoRun(4)))).toBe("C1 saved at 7");
  expect(next.save(asks("B2/b", "ann", undoRun(4)))).toBe("B2 undone at 7");
  expect(objectsOf(next.core)).toEqual(objectsOf(core));
});

test("what comes back, as in the specification", async () => {
  const { core, save } = await newLog();

  const steps: ReadonlyArray<[asked: Proposal, x: string]> = [
    [edit("S1/a", "ann", [create("card", { x: 0 })]), "0 by ann"],
    [asks("R1/a", "red for ann", startRun()), "0 by ann"],
    [asks("B1/a", "blue for ann", startRun()), "0 by ann"],
    [edit("R2/b", "red 2/ann", [set("card", "x", 1)]), "1 by red 2/ann"],
    [edit("B2/b", "blue 3/ann", [set("card", "x", 2)]), "2 by blue 3/ann"],
    [asks("S2/b", "ann", undoRun(3)), "1 by red 2/ann"],
    [edit("R3/c", "red 2/ann", [set("card", "x", 3)]), "3 by red 2/ann"],
    [asks("S3/c", "ann", undoRun(2)), "0 by ann"],
  ];

  for (const [asked, x] of steps) {
    expect(save(asked)).toBeTypeOf("object");
    expect(cardOf(core)["x"]).toBe(x);
  }
});

test("an undo of a field that another undo took away has no line", async () => {
  const { core, log, save } = await newLog(
    entry("S1/a", "ann", [created("card", { x: 1 })]),
    started("R1/a", "bot 2/ann"),
    entry("R2/b", "bot 2/ann", [fieldSet("card", "x", 2, 1, "ann")]),
    started("R3/a", "cat 4/ann"),
    entry("R4/b", "cat 4/ann", [fieldSet("card", "x", 3, 2, "bot 2/ann")]),
    undone("R5/a", "ben", 4, line("card", { x: [] })),
  );

  expect(save(asks("C1/a", "dan", undoRun(2)))).toEqual(undone("C1/a", "dan", 2));
  expect(cardOf(core)).toEqual({});

  const next = await newLog(...log);

  expect(objectsOf(next.core)).toEqual(objectsOf(core));
});

test("an undo skips an absent field, keeps another writer's equal value and restores the rest", async () => {
  const { core, log, save } = await newLog(
    entry("S1/a", "ann", [created("card", { x: 0, y: 0, z: 0 })]),
    started("R1/a", "bot 2/ann"),
    entry("R2/b", "bot 2/ann", [
      fieldSet("card", "x", 1, 0, "ann"),
      fieldSet("card", "y", 1, 0, "ann"),
      fieldSet("card", "z", 1, 0, "ann"),
    ]),
    started("R3/a", "cat 4/ann"),
    entry("R4/b", "cat 4/ann", [fieldSet("card", "x", 2, 1, "bot 2/ann")]),
    undone("R5/a", "ben", 4, line("card", { x: [] })),
    entry("S2/b", "ben", [fieldSet("card", "y", 1, 1, "bot 2/ann")]),
  );

  const opened = await newCore();

  for (const part of takeAll(core)) {
    expect(brief(opened, loadPart(part))).toBe("nothing");
  }

  const undo = asks("C1/a", "dan", undoRun(2));
  const expected = undone("C1/a", "dan", 2, line("card", { z: [0, "ann"] }, { y: "ben" }));

  expect(save(undo)).toEqual(expected);
  expect(cardOf(core)).toEqual({ y: "1 by ben", z: "0 by ann" });
  expect(objectsOf((await newLog(...log)).core)).toEqual(objectsOf(core));
  expect(tell(opened, decide(undo))).toMatchObject({ toStore: [expected] });
  expect(brief(opened, stored(8))).toBe("C1 saved at 8");
  expect(objectsOf(opened)).toEqual(objectsOf(core));
});

test("a format 5 history converts to format 6, and its stored undo by run number is refused", async () => {
  const entries = readFileSync(new URL("./undo-5.hex", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map((hex) => {
      const entry = decodeEntry(Buffer.from(hex, "hex"));

      if (!entry.ok || entry.value.format !== 5) {
        throw new Error("Expected the original format 5 history");
      }

      return bytesOf({ ...entry.value, format: 6 });
    });

  const core = await newCore();
  expect(brief(core, load(0, ...entries.slice(0, 6)))).toBe("nothing");
  expect(save(core, 6, asks("D1/a", "dan", undoRun(2)))).toEqual(
    undone("D1/a", "dan", 2, line("o", {}, { x: "cat 2/ben" })),
  );
  const opened = await newCore();
  expect(brief(opened, load(0, ...entries.slice(0, 6)))).toBe("nothing");
  expect(brief(opened, load(6, ...entries.slice(6)))).toBe("fault badEntry");
  expect(objectsOf(opened)[0]?.fields).toMatchObject([{ name: "x", writer: "cat 2/ben" }]);
});

test("a stored undo needs the full author of the run in the copy", async () => {
  const other = "cat 2/ben";

  const { core } = await newLog(
    entry("S1/a", "ann", [created("a", { x: 0 }), created("b", { x: 0 })]),
    started("R1/a", "bot 2/ann"),
    started("R2/b", "cat 3/ann"),
    entry("R3/c", "cat 3/ann", [fieldSet("a", "x", 2, 0, "ann"), fieldSet("b", "x", 2, 0, "ann")]),
    undone("R4/d", "ben", 3, line("a", { x: [1, other] }), line("b", { x: [1, other] })),
  );

  const back = line("a", { x: [0, "ann"] });
  const changed = line("b", {}, { x: other });
  const held = line("b", {}, { x: { held: other } });

  expect(brief(core, load(5, bytesOf(undone("C1/a", "dan", 2, back, changed))))).toBe(
    "fault badEntry",
  );
  expect(brief(core, load(5, bytesOf(undone("C1/a", "dan", 2, back, held))))).toBe(
    "fault badEntry",
  );
});

test("an undo keeps a field that another author wrote in the same run", async () => {
  const { core, log, save } = await newLog(
    entry("S1/a", "ann", [created("card", { x: 0 })]),
    started("R1/a", "bot 2/ann"),
    entry("R2/b", "bot 2/ann", [fieldSet("card", "x", 1, 0, "ann")]),
    started("R3/a", "cat 4/ann"),
    entry("R4/b", "cat 4/ann", [fieldSet("card", "x", 2, 1, "bot 2/ann")]),
    undone("R5/a", "ben", 4, line("card", { x: [1, "cat 2/ben"] })),
  );

  expect(save(asks("C1/a", "dan", undoRun(2)))).toEqual(
    undone("C1/a", "dan", 2, line("card", {}, { x: "cat 2/ben" })),
  );
  expect(cardOf(core)).toEqual({ x: "1 by cat 2/ben" });

  const next = await newLog(...log);

  expect(objectsOf(next.core)).toEqual(objectsOf(core));
});

test("the old run number rule cannot justify removing a node in the same undo", async () => {
  const { core } = await newLog(
    entry("S1/a", "ann", [created("a", { x: 0 })]),
    started("R1/a", "bot 2/ann"),
    entry("R2/b", "bot 2/ann", [created("b")]),
    started("R3/c", "cat 4/ann"),
    entry("R4/d", "cat 4/ann", [fieldSet("a", "x", 2, 0, "ann")]),
    undone("R5/e", "ben", 4, line("a", { x: [1, "cat 2/ben"] })),
  );

  const removeB = lineWith("b", { removed: true });
  const before = objectsOf(core);
  const mixed = undone("C1/a", "dan", 2, line("a", { x: [0, "ann"] }), removeB);
  expect(brief(core, load(6, bytesOf(mixed)))).toBe("fault badEntry");
  expect(objectsOf(core)).toEqual(before);
  expect(brief(core, load(6, bytesOf(undone("C1/a", "dan", 2, removeB))))).toBe("nothing");
  expect(objectsOf(core)).toEqual(before.filter(({ id }) => id === "a"));
});

test("an undo takes away a field that the run wrote after another undo gave it back", async () => {
  const { core, log, save } = await newLog(
    entry("S1/a", "ann", [created("card", { x: 1, y: 1 })]),
    started("R1/a", "bot 2/ann"),
    entry("R2/b", "bot 2/ann", [fieldSet("card", "y", 2, 1, "ann")]),
    started("R3/a", "cat 4/ann"),
    entry("R4/b", "cat 4/ann", [fieldSet("card", "x", 2, 1, "ann")]),
    undone("R5/a", "ben", 4, line("card", { x: [1, "bot 2/ann"] })),
  );

  expect(save(edit("B1/a", "bot 2/ann", [set("card", "x", 3)]))).toEqual(
    entry("B1/a", "bot 2/ann", [fieldSet("card", "x", 3, 1, "bot 2/ann")]),
  );
  expect(cardOf(core)).toEqual({ x: "3 by bot 2/ann", y: "2 by bot 2/ann" });

  const opened = await newCore();

  for (const part of takeAll(core)) {
    expect(brief(opened, loadPart(part))).toBe("nothing");
  }

  const undo = asks("C1/a", "dan", undoRun(2));

  expect(save(undo)).toEqual(undone("C1/a", "dan", 2, line("card", { x: [], y: [1, "ann"] })));
  expect(cardOf(core)).toEqual({ y: "1 by ann" });
  expect(brief(opened, decide(undo))).toBe("1 to store after 7");
  expect(brief(opened, stored(8))).toBe("C1 saved at 8");
  expect(objectsOf(opened)).toEqual(objectsOf(core));

  const next = await newLog(...log);

  expect(objectsOf(next.core)).toEqual(objectsOf(core));
});

const begun: ReadonlyArray<Entry> = [
  entry("S1/s", "ann", [created("card", { x: 1, y: 1 })]),
  started("A1/a", "bot 2/ann"),
];

const answerOf = (saved: Entry | string): string => (is(string(), saved) ? saved : "saved");

const inRun = (asked: Proposal, run: number): Proposal => ({
  ...asked,
  edit: { ...asked.edit, run },
});

const setX = (author: string) => edit("B1/b", author, [set("card", "x", 2)]);

test.each<[what: string, asked: Proposal, reason: string]>([
  ["a person who acts in a run", inRun(setX("ann"), 2), "runEnded"],
  ["an agent that names no run", setX("bot for ann"), "runEnded"],
  ["an agent in an entry that is no start", setX("bot 1/ann"), "runEnded"],
  ["an agent in a run from later", setX("bot 3/ann"), "runEnded"],
  ["another agent in this run", setX("cat 2/ann"), "runEnded"],
  ["the agent for another person", setX("bot 2/ben"), "runEnded"],
  ["an end by an agent without a run", asks("B1/b", "bot for ann", endRun(2)), "runEnded"],
  ["an undo by an agent without a run", asks("B1/b", "bot for ann", undoRun(2)), "runEnded"],
  ["the end of a run that is not there", asks("B1/b", "ann", endRun(1)), "runEnded"],
  ["the undo of an entry that is no start", asks("B1/b", "ann", undoRun(1)), "runMissing"],
  ["the undo of a run from later", asks("B1/b", "ann", undoRun(3)), "runMissing"],
  ["a start by a person", asks("B1/b", "ann", startRun()), "unknownKind"],
  ["a start by a person in a run", inRun(asks("B1/b", "ann", startRun()), 2), "unknownKind"],
  ["a start in a run", asks("B1/b", "bot 2/ann", startRun()), "unknownKind"],
])("%s is refused, and the run goes on", async (_, asked, reason) => {
  const { core, save } = await newLog(...begun);

  expect(answerOf(save(asked))).toBe(`B1 refused ${reason}`);
  expect(cardOf(core)).toEqual({ x: "1 by ann", y: "1 by ann" });
  expect(save(edit("A2/b", "bot 2/ann", [set("card", "x", 3)]))).toEqual(
    entry("A2/b", "bot 2/ann", [fieldSet("card", "x", 3, 1, "ann")]),
  );
});

test("an ended run takes no edit and no second end, and one click still puts it back", async () => {
  const { core, save } = await newLog(...begun);

  save(edit("A2/b", "bot 2/ann", [set("card", "x", 2)]));

  expect(save(asks("A3/c", "bot 2/ann", endRun(2)))).toEqual(ended("A3/c", "bot 2/ann", 2));
  expect(answerOf(save(edit("A4/d", "bot 2/ann", [set("card", "y", 2)])))).toBe(
    "A4 refused runEnded",
  );
  expect(answerOf(save(asks("A5/e", "bot 2/ann", undoRun(2))))).toBe("A5 refused runEnded");
  expect(answerOf(save(asks("B1/a", "ann", endRun(2, "stopped"))))).toBe("B1 refused runEnded");
  expect(save(asks("B2/b", "ann", undoRun(2)))).toEqual(
    undone("B2/b", "ann", 2, line("card", { x: [1, "ann"] })),
  );
  expect(cardOf(core)).toEqual({ x: "1 by ann", y: "1 by ann" });
  expect(answerOf(save(asks("B3/c", "ann", endRun(2))))).toBe("B3 refused runEnded");
});

test("an agent undoes its own open run, and that ends it", async () => {
  const { core, save } = await newLog(...begun);

  save(edit("A2/b", "bot 2/ann", [set("card", "x", 2)]));

  expect(save(asks("A3/c", "bot 2/ann", undoRun(2)))).toEqual(
    undone("A3/c", "bot 2/ann", 2, line("card", { x: [1, "ann"] })),
  );
  expect(answerOf(save(edit("A4/d", "bot 2/ann", [set("card", "x", 2)])))).toBe(
    "A4 refused runEnded",
  );
  expect(save(asks("C1/a", "cat for ben", undoRun(2))), "whoever asks").toBe("C1 undone at 4");
  expect(cardOf(core)).toEqual({ x: "1 by ann", y: "1 by ann" });
});

test("a run that wrote nothing is undone without an object", async () => {
  const { save } = await newLog(...begun);

  expect(save(asks("B1/a", "ann", undoRun(2)))).toEqual(undone("B1/a", "ann", 2));
  expect(answerOf(save(asks("B2/b", "ann", undoRun(2))))).toBe("B2 undone at 3");
});

test("an end stops only the run that it names", async () => {
  const { save } = await newLog(...begun, started("C1/a", "cat 3/ben"));

  expect(save(asks("A2/b", "bot 2/ann", endRun(3, "stopped")))).toEqual(
    ended("A2/b", "bot 2/ann", 3, "stopped"),
  );
  expect(answerOf(save(edit("C2/b", "cat 3/ben", [set("card", "x", 2)])))).toBe(
    "C2 refused runEnded",
  );
  expect(save(edit("A3/c", "bot 2/ann", [set("card", "x", 2)]))).toBeTypeOf("object");
});

const cardWith = (x: number, writer: string) => object("card", { x: [x, writer], y: [1, "ann"] });

test.each<[what: string, changes: ReadonlyArray<NamedChange>]>([
  ["made an object", [created("new")]],
  ["wrote a field and made an object", [fieldSet("card", "x", 2, 1, "ann"), created("new")]],
  ["made an object and wrote a field", [created("new"), fieldSet("card", "x", 2, 1, "ann")]],
  ["moved an object", [moved("card", { order: "81", x: 2 }, {}, "ann")]],
  ["deleted an object", [deleted(cardWith(1, "ann"))]],
  [
    "wrote a field and deleted its object",
    [fieldSet("card", "x", 2, 1, "ann"), deleted(cardWith(2, "bot 2/ann"))],
  ],
  ["changed only an object's position", [pointSet("card", 2, 1, { x: 0, y: 0 }, "ann")]],
])("an undo leaves nothing of a run that %s", async (_, made) => {
  const { core, log, save } = await newLog(...begun, entry("A2/b", "bot 2/ann", made));

  expect(save(asks("B1/a", "ann", undoRun(2)))).toBeTypeOf("object");
  expect(objectsOf(core)).toEqual(objectsOf((await newLog(...begun)).core));
  expect(objectsOf(core).map(({ id }) => id)).toEqual(["card"]);
  expect(cardOf(core)).toEqual({ x: "1 by ann", y: "1 by ann" });
  expect(objectsOf((await newLog(...log)).core)).toEqual(objectsOf(core));
});

test("an undo keeps a card when a person edited a field that the run created", async () => {
  const { core, log, save } = await newLog(started("A1/a", "bot 1/ann"));

  save(edit("A2/b", "bot 1/ann", [create("card", { title: "Cups", week: 10 })]));
  save(edit("B1/b", "ben", [set("card", "title", "Mugs")]));

  expect(save(asks("C1/c", "ann", undoRun(1)))).toEqual(
    undone("C1/c", "ann", 1, (place) => ({
      ...line("card", {})(place),
      objectStays: KeptReason.inUse,
      objectWriter: place("ben"),
    })),
  );

  for (const copy of [core, (await newLog(...log)).core]) {
    expect(cardOf(copy)).toEqual({ title: "Mugs by ben", week: "10 by bot 1/ann" });
  }
});

test("an undo moves a card home before removing the group that the run made", async () => {
  const { core, log, save } = await newLog(...begun);
  const before = objectsOf(core);

  save(edit("A2/b", "bot 2/ann", [create("group")]));
  save(edit("A3/c", "bot 2/ann", [move("card", { in: "group", x: 64 }, "")]));
  expect(objectsOf(core).map(({ place }) => place.parentId)).toEqual(["group", ""]);
  expect(save(asks("B1/b", "ben", undoRun(2)))).toBeTypeOf("object");

  for (const copy of [core, (await newLog(...log)).core]) {
    expect(objectsOf(copy)).toEqual(before);
    expect(view(copy, "confirmed").whole.deletedIds).toEqual(["group"]);
  }
});

const all = (to: number) => ["c", "b", "a"].map((name) => set("card", name, to));

test("an undo gives back what was there, also nothing, and takes a new field away", async () => {
  const { core, log, save } = await newLog(
    entry("S1/s", "ann", [created("card", { a: null, c: "old", d: 1 })]),
    started("A1/a", "bot 2/ann"),
  );

  const start = objectsOf(core);

  save(edit("A2/b", "bot 2/ann", all(5)));
  save(edit("A3/c", "bot 2/ann", all(6)));

  expect(save(asks("B1/a", "ben", undoRun(2)))).toEqual(
    undone("B1/a", "ben", 2, line("card", { a: [null, "ann"], b: [], c: ["old", "ann"] })),
  );
  expect(objectsOf(core)).toEqual(start);
  expect(objectsOf((await newLog(...log)).core)).toEqual(start);
  expect(save(edit("B2/b", "ben", [set("card", "b", 7)])), "nobody wrote b").toEqual(
    entry("B2/b", "ben", [fieldSet("card", "b", 7, null)]),
  );
});

const both = (id: string) => [set(id, "y", 2), set(id, "x", 2)];

test("an undo takes back what the same group decided just before it", async () => {
  const { core, log } = await newLog(...begun);

  const said = tell(
    core,
    decide(
      seenUpTo(log.length, edit("A2/b", "bot 2/ann", [set("card", "x", 2)])),
      seenUpTo(log.length, asks("B1/a", "ann", undoRun(2))),
    ),
  );

  expect(said).toMatchObject({
    toStore: [expect.anything(), undone("B1/a", "ann", 2, line("card", { x: [1, "ann"] }))],
  });
  tell(core, stored(log.length + 2));
  expect(cardOf(core)).toEqual({ x: "1 by ann", y: "1 by ann" });
});

test("of two undos in one group, the second one works on what the first one left", async () => {
  const { core, log, save } = await newLog(...begun, started("A2/b", "cat 3/ben"));

  save(edit("A3/a", "bot 2/ann", [set("card", "x", 2)]));
  save(edit("A4/b", "cat 3/ben", [set("card", "x", 3)]));

  const said = tell(
    core,
    decide(
      seenUpTo(log.length, asks("B1/a", "ben", undoRun(3))),
      seenUpTo(log.length, asks("B2/b", "ann", undoRun(2))),
    ),
  );

  expect(said).toMatchObject({
    toStore: [
      undone("B1/a", "ben", 3, line("card", { x: [2, "bot 2/ann"] })),
      undone("B2/b", "ann", 2, line("card", { x: [1, "ann"] })),
    ],
  });
});

test("an undo leaves an object alone that the same group deleted just before it", async () => {
  const { core, log, save } = await newLog(...begun);

  save(edit("A2/b", "bot 2/ann", [set("card", "x", 2)]));

  const said = tell(
    core,
    decide(
      seenUpTo(log.length, edit("B1/a", "ben", [remove("card")])),
      seenUpTo(log.length, asks("B2/b", "ben", undoRun(2))),
    ),
  );

  expect(said).toMatchObject({
    toStore: [expect.anything(), undone("B2/b", "ben", 2, goneLine("card"))],
  });
});

test("an undo keeps what others wrote, and says who", async () => {
  const ids = ["a", "b", "c"];

  const { core, save } = await newLog(
    entry(
      "S1/s",
      "ann",
      ids.map((id) => created(id, { x: 1, y: 1, z: 1 })),
    ),
    started("A1/a", "bot 2/ann"),
  );

  save(edit("A2/b", "bot 2/ann", ids.toReversed().flatMap(both)));
  save(edit("B1/a", "ben", [set("a", "x", 2), set("a", "z", 3), remove("b")]));
  save(edit("C1/a", "cid", [set("c", "x", 3), set("c", "y", 3)]));

  ask(core, changes(0));
  expect(save(asks("D1/a", "dan", undoRun(2)))).toEqual(
    undone(
      "D1/a",
      "dan",
      2,
      line("a", { y: [1, "ann"] }, { x: "ben" }),
      goneLine("b"),
      line("c", {}, { x: "cid", y: "cid" }),
    ),
  );
  expect(objectsOf(core)).toEqual([
    object("a", { x: [2, "ben"], y: [1, "ann"], z: [3, "ben"] }),
    object("c", { x: [3, "cid"], y: [3, "cid"], z: [1, "ann"] }),
  ]);
  expect(say(ask(core, changes(1))), "only the object where something went back").toMatchObject({
    value: { whole: false, objects: [{ id: "a" }], removedIds: [] },
  });
});

test("an undo gives back what stood under the last write of the run", async () => {
  const { core, save } = await newLog(...begun);

  save(edit("A2/b", "bot 2/ann", [set("card", "x", 2)]));
  save(edit("B1/a", "ben", [set("card", "x", 3)]));
  save(edit("A3/c", "bot 2/ann", [set("card", "x", 4)]));
  save(edit("A4/d", "bot 2/ann", [set("card", "x", 5)]));

  expect(save(asks("C1/a", "cid", undoRun(2)))).toEqual(
    undone("C1/a", "cid", 2, line("card", { x: [3, "ben"] })),
  );
  expect(cardOf(core)["x"]).toBe("3 by ben");
});

test("an undo can bring back the work of a run that is undone", async () => {
  const { core, save } = await newLog(...begun, started("C1/a", "cat 3/ben"));

  save(edit("A2/b", "bot 2/ann", [set("card", "x", 2)]));
  save(edit("C2/b", "cat 3/ben", [set("card", "x", 3)]));

  expect(save(asks("B1/a", "ann", undoRun(2)))).toEqual(
    undone("B1/a", "ann", 2, line("card", {}, { x: "cat 3/ben" })),
  );
  expect(save(asks("B2/b", "ann", undoRun(3)))).toEqual(
    undone("B2/b", "ann", 3, line("card", { x: [2, "bot 2/ann"] })),
  );
  expect(cardOf(core)["x"]).toBe("2 by bot 2/ann");
  expect(answerOf(save(asks("B3/c", "ann", undoRun(2))))).toBe("B3 undone at 6");
});

test("a run that is only guessed changes nothing, and its number is settled there", async () => {
  const { core } = await newLog(
    ...begun,
    entry("A2/b", "bot 2/ann", [fieldSet("card", "x", 2, 1, "ann")]),
  );

  expect(
    brief(
      core,
      preview(
        asks("C1/a", "cat for ben", startRun()),
        seenUpTo(3, edit("C2/b", "cat 4/ben", [set("card", "x", 9)])),
        asks("B1/a", "ann", undoRun(2)),
        asks("A3/c", "bot 2/ann", endRun(2)),
        seenUpTo(3, edit("A4/d", "bot 2/ann", [set("card", "y", 2)])),
        asks("A3/x", "bot 2/ann", endRun(2)),
        edit("B1/x", "ann", [set("card", "y", 3)]),
      ),
    ),
  ).toBe("nothing");
  expect(shown(core)).toEqual({ card: { x: 2, y: 2 } });
  expect(brief(core, decide(asks("B1/a", "ann", undoRun(2))))).toBe("1 to store after 3");
});

test("a guess knows the runs of the decided entries, and says what became of an undo", async () => {
  const { core, save } = await newLog(...begun);
  const again = asks("B2/b", "ann", undoRun(2));

  save(asks("B1/a", "ann", undoRun(2)));

  expect(answerOf(save(again))).toBe("B2 undone at 3");
  expect(brief(core, preview(again, edit("A2/b", "bot 2/ann", [set("card", "x", 5)])))).toBe(
    "B2 undone at 3",
  );
  expect(shown(core)).toEqual({ card: { x: 1, y: 1 } });
});

test("a snapshot keeps an open run and the last 1,000 closings, including an undo", async () => {
  const core = await newCore();

  const entries = [
    started("A1/a", "bot 1/ann"),
    started("B1/b", "cat 2/ben"),
    undone("C1/c", "cid", 2),
    started("B2/b", "cat 4/ben"),
    undone("C2/c", "cid", 4),
  ];

  for (let number = 0; number < 999; number += 1) {
    const run = entries.length + 1;
    const agent = `cat ${run}/ben`;
    entries.push(started(`B${run}/b`, agent), ended(`B${run + 1}/b`, agent, run));
  }

  let after = 0;

  for (const group of inParts(entries, 100)) {
    expect(brief(core, load(after, ...group.map(bytesOf)))).toBe("nothing");
    after += group.length;
  }

  const opened = await newCore();

  for (const part of takeAll(core)) {
    expect(brief(opened, loadPart(part))).toMatch(/^(nothing|loaded)$/u);
  }

  for (const copy of [core, opened]) {
    const undo = (run: number) => brief(copy, decide(asks(`D${run}/d`, "dan", undoRun(run))));
    expect(undo(2)).toBe("D2 refused runTooOld");
    expect(undo(3)).toBe("D3 refused runMissing");
    expect(undo(4)).toBe("D4 undone at 5");
    expect(undo(1)).toBe(`1 to store after ${after}`);
  }
});

test("a group that is dropped takes its starts, ends and undos with it", async () => {
  const { core, save } = await newLog(...begun);

  const lost = [
    asks("C1/a", "cat for ben", startRun()),
    seenUpTo(3, edit("C2/b", "cat 3/ben", [set("card", "x", 3)])),
    seenUpTo(4, edit("A2/b", "bot 2/ann", [set("card", "x", 4)])),
    asks("B1/a", "ann", undoRun(2)),
    asks("B2/b", "ann", undoRun(3)),
  ];

  expect(brief(core, decide(...lost))).toBe("5 to store after 2");
  expect(brief(core, dropped(7, "tooLarge"))).toBe(
    ["C1", "C2", "A2", "B1", "B2"].map((who) => `${who} refused tooLarge`).join(", "),
  );
  expect(save(edit("A3/c", "bot 2/ann", [set("card", "x", 5)]))).toEqual(
    entry("A3/c", "bot 2/ann", [fieldSet("card", "x", 5, 1, "ann")]),
  );
  expect(answerOf(save(asks("B3/c", "ann", undoRun(3))))).toBe("B3 refused runMissing");
  expect(save(asks("B4/d", "ann", undoRun(2)))).toEqual(
    undone("B4/d", "ann", 2, line("card", { x: [1, "ann"] })),
  );
});

const unknown = new Uint8Array([0xf8, 0x07, 0x01]);
const nothing = asks("B1/a", "bot 2/ann", undoRun(2));

test.each<[what: string, asked: Proposal, reason: string]>([
  ["neither changes nor a request", edit("B1/a", "ann", []), "noChanges"],
  [
    "only an unknown field",
    { ...nothing, edit: { ...edit("B1/a", "ann", []).edit, unknown } },
    "unknownKind",
  ],
  ["only an unknown request", asks("B1/a", "bot 2/ann", { case: "unknown" }), "unknownKind"],
  [
    "changes and a request",
    { ...nothing, edit: { ...nothing.edit, changes: [set("card", "x", 2)] } },
    "unknownKind",
  ],
  [
    "an unknown reason for an end",
    asks("B1/a", "bot 2/ann", { case: "endRun", value: { run: 2, reason: 9 } }),
    "unknownKind",
  ],
  [
    "an unknown field in its request",
    asks("B1/a", "bot 2/ann", { case: "undoRun", value: { run: 2, unknown } }),
    "unknownKind",
  ],
])("an edit with %s is refused", async (_, asked, reason) => {
  const { save } = await newLog(...begun);

  expect(answerOf(save(asked))).toBe(`B1 refused ${reason}`);
});

const worked: ReadonlyArray<Entry> = [
  entry("S1/s", "ann", [
    created("card", { v: 1, w: 1, x: 1, y: 1 }),
    created("gone", { x: 1 }),
    created("pin", { x: 1 }),
  ]),
  started("A1/a", "bot 2/ann"),
  entry("A2/b", "bot 2/ann", [
    fieldSet("card", "v", 2, 1, "ann"),
    fieldSet("card", "x", 2, 1, "ann"),
    fieldSet("card", "y", 2, 1, "ann"),
    fieldSet("card", "z", 2, null),
    fieldSet("gone", "x", 2, 1, "ann"),
    fieldSet("pin", "x", 2, 1, "ann"),
  ]),
  started("D1/a", "dog 4/dan"),
  entry("B1/a", "ben", [
    fieldSet("card", "x", 3, 2, "bot 2/ann"),
    deleted(object("gone", { x: [2, "bot 2/ann"] })),
  ]),
];

const [v, y, z] = [[1, "ann"], [1, "ann"], []] as const;
const card = line("card", { v, y, z }, { x: "ben" });
const pin = line("pin", { x: [1, "ann"] });
const rightLines = [card, goneLine("gone"), pin];
const wrong = (...lines: Array<Parameters<typeof undone>[3]>) => undone("C1/a", "cid", 2, ...lines);

const goneWith = (part: Parameters<typeof lineWith>[1]) =>
  wrong(card, lineWith("gone", { objectStays: KeptReason.deleted, ...part }), pin);

const cardAs = (made: NamedLine) => wrong(made, goneLine("gone"), pin);

test.each<[what: string, entry: Entry]>([
  ["a start by a person", started("C1/a", "cid")],
  ["a start with the number of an older run", started("C1/a", "cat 2/cid")],
  ["a start with a number from later", started("C1/a", "cat 7/cid")],
  ["an edit in an entry that is no start", entry("C1/a", "bot 3/ann", [created("new")])],
  ["an edit by another agent", entry("C1/a", "cat 2/ann", [created("new")])],
  ["an edit for another person", entry("C1/a", "bot 2/ben", [created("new")])],
  ["an end by an agent without this run", ended("C1/a", "cat 2/ann", 2)],
  ["an end of a run that is not there", ended("C1/a", "cid", 3)],
  [
    "an end with an unknown reason",
    entryOf("C1/a", "cid", (asked) => ({
      case: "runEnded",
      value: { ...asked, run: 2, reason: 9 },
    })),
  ],
  ["an undo of an entry that is no start", undone("C1/a", "cid", 3)],
  ["an undo of a run from later", undone("C1/a", "cid", 6)],
  ["an undo by an agent without this run", undone("C1/a", "cat 2/ann", 2, ...rightLines)],
  ["its number settled", undone("B1/a", "ben", 2, ...rightLines)],
  ["lines in another order", wrong(goneLine("gone"), card, pin)],
  ["a line twice", wrong(card, goneLine("gone"), goneLine("gone"), pin)],
  ["a line that says nothing", cardAs(line("card", {}))],
  ["an object that is not there", wrong(card, goneLine("gone"), line("none", { x: [1, "ann"] }))],
  ["a deleted object where something went back", wrong(card, line("gone", { x: [1, "ann"] }), pin)],
  ["a deleted object without a kept part", wrong(card, line("gone", {}), pin)],
  ["a deleted object that also goes", goneWith({ removed: true })],
  ["a deleted object with another reason", goneWith({ objectStays: KeptReason.changed })],
  ["a deleted object with a writer", goneWith({ objectWriter: 1 })],
  ["an object that is there as deleted", cardAs(goneLine("card"))],
  ["fields that went back in another order", cardAs(line("card", { y, v, z }, { x: "ben" }))],
  ["a field that went back and was not there", cardAs(line("card", { none: [], v, y, z }))],
  [
    "a field that went back and is by somebody else",
    cardAs(line("card", { v, x: [1, "ann"], y, z })),
  ],
  [
    "a field that went back and was kept",
    cardAs(line("card", { v, y, z }, { x: "ben", y: "ann" })),
  ],
  ["kept fields in another order", cardAs(line("card", { v, y, z }, { x: "ben", w: "ann" }))],
  ["a kept field that is not there", cardAs(line("card", { v, y, z }, { none: "ann", x: "ben" }))],
  ["a kept field with another writer", cardAs(line("card", { v, y, z }, { x: "ann" }))],
  ["a kept field of the run itself", cardAs(line("card", { v, z }, { x: "ben", y: "bot 2/ann" }))],
  ["a held field of somebody else", cardAs(line("card", { v, y, z }, { x: { held: "ben" } }))],
  [
    "a held field with another writer than it has",
    cardAs(line("card", { v, y, z }, { x: { held: "bot 2/ann" } })),
  ],
  ["a deleted object as held", goneWith({ objectStays: KeptReason.held })],
])("an entry with %s does not fit, and nothing of it stays", async (_, bad) => {
  const { core } = await newLog(...worked);
  const before = objectsOf(core);
  const right = undone("C1/a", "cid", 2, ...rightLines);

  expect(brief(core, load(worked.length, bytesOf(bad)))).toBe("fault badEntry");
  expect(objectsOf(core)).toEqual(before);
  expect(brief(core, load(worked.length, bytesOf(right)))).toBe("nothing");
  expect(brief(core, load(worked.length + 1, bytesOf(undone("C2/b", "cid", 2))))).toBe(
    "fault badEntry",
  );
  expect(brief(core, load(worked.length + 1, bytesOf(ended("C2/b", "cid", 2))))).toBe(
    "fault badEntry",
  );
});

test("an entry with a field put back with the run as its writer fits", async () => {
  const { core } = await newLog(...worked);
  const entry = cardAs(line("card", { v: [1, "bot 2/ann"] }));

  expect(brief(core, load(worked.length, bytesOf(entry)))).toBe("nothing");
  expect(cardOf(core)).toEqual({
    v: "1 by bot 2/ann",
    w: "1 by ann",
    x: "3 by ben",
    y: "2 by bot 2/ann",
    z: "2 by bot 2/ann",
  });
});

test("an entry says whom an undo names, in the order of its lines", async () => {
  const { save } = await newLog(...worked);
  const made = save(asks("C1/a", "cid", undoRun(2)));

  expect(made).toEqual(undone("C1/a", "cid", 2, ...rightLines));
  expect(made).toMatchObject({ writers: [{ id: "cid" }, { id: "ann" }, { id: "ben" }] });
});

const long = "t".repeat(65_536);
const free = maxSize.canvasObject - 512 - 8 - 5 * 257 - 3 * long.length;

test("a field without room stays, and the largest one that fits goes back", async () => {
  const { core, log, save } = await newLog(
    entry("S1/s", "ann", [created("card", { a: long, b: long, c: long, d: "", e: "" })]),
    started("A1/a", "bot 2/ann"),
  );

  save(edit("A2/b", "bot 2/ann", [set("card", "a", "")]));
  save(edit("B1/a", "ben", [set("card", "e", "t".repeat(free + 1))]));

  expect(save(asks("C1/a", "cid", undoRun(2)))).toEqual(
    undone("C1/a", "cid", 2, (place) => ({
      ...line("card", {})(place),
      keptFields: [{ field: "a", reason: KeptReason.objectFull, writer: place("bot 2/ann") }],
    })),
  );
  expect(cardOf(core)["a"]).toBe(" by bot 2/ann");
  log.splice(4, 1);

  const other = await newLog(...log);

  other.save(edit("B2/b", "ben", [set("card", "e", "t".repeat(free))]));
  expect(other.save(asks("C1/a", "cid", undoRun(2)))).toEqual(
    undone("C1/a", "cid", 2, line("card", { a: [long, "ann"] })),
  );
});

const names = (count: number) =>
  Array.from({ length: count }, (_, at) => `c${String(at).padStart(5, "0")}`);

const most = Math.floor((maxItems.entry - 3) / 2);

const inParts = <T>(all: ReadonlyArray<T>, size: number): Array<ReadonlyArray<T>> =>
  Array.from({ length: Math.ceil(all.length / size) }, (_, at) =>
    all.slice(at * size, (at + 1) * size),
  );

test.each([
  [most, "saved"],
  [most + 1, "A7 refused runFull"],
])("a run writes to %d objects: %s", { timeout: 60_000 }, async (count, last) => {
  const ids = names(count);
  const { core, log, save } = await newLog();

  const answersTo = (parts: ReadonlyArray<Proposal>) => parts.map((part) => answerOf(save(part)));

  const creates = inParts(ids, 1000).map((part, at) =>
    edit(
      `S${at + 1}/s`,
      "ann",
      part.map((id) => create(id, { x: false })),
    ),
  );

  const writes = inParts(ids, 1800).map((part, at) =>
    edit(
      `A${at + 2}/a`,
      "bot 12/ann",
      part.map((id) => set(id, "x", true)),
    ),
  );

  expect(new Set(answersTo(creates))).toEqual(new Set(["saved"]));
  save(asks("A1/a", "bot for ann", startRun()));
  expect(answersTo(writes)).toEqual(["saved", "saved", "saved", "saved", "saved", last]);

  if (last === "saved") {
    expect(answerOf(save(edit("A8/a", "bot 12/ann", [set("c00001", "y", true)])))).toBe("saved");
    expect(save(edit("A9/a", "bot 12/ann", [set("c00001", "z", true)]))).toBe("A9 refused runFull");

    const undo = asks("B1/a", "ben", undoRun(12));

    const full = undone(
      "B1/a",
      "ben",
      12,
      line("c00000", {}, { x: { held: "bot 12/ann" } }),
      line("c00001", { x: [false, "ann"], y: [] }),
      ...ids.slice(2).map((id) => line(id, { x: [false, "ann"] })),
    );

    expect(tell(core, decideWhile(["c00000"], undo))).toMatchObject({ toStore: [full] });
    expect(brief(core, stored(log.length + 1))).toBe(`B1 saved at ${log.length + 1}`);
    log.push(full);
  } else {
    expect(save(asks("B1/a", "ann", undoRun(12)))).toEqual(
      undone("B1/a", "ann", 12, ...ids.slice(0, 9000).map((id) => line(id, { x: [false, "ann"] }))),
    );
  }

  expect(objectsOf((await newLog(...log)).core)).toEqual(objectsOf(core));
});
