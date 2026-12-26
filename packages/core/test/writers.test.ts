import type { Proposal } from "../gen/core.ts";
import { type CanvasObject, type Entry, maxSize } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { ask, type Core } from "../src/core.ts";
import {
  asks,
  authorOf,
  brief,
  bytesOf,
  changes,
  create,
  created,
  decide,
  decideAt,
  deleted,
  dropped,
  edit,
  entry,
  fieldSet,
  load,
  nameOfAuthor,
  newCore,
  object,
  pagesOf,
  plain,
  preview,
  read,
  readEntries,
  remove,
  say,
  seenUpTo,
  set,
  shown,
  started,
  startRun,
  stored,
  tell,
  view,
  saveAll,
} from "./words.ts";

const fieldsOf = ({ fields }: CanvasObject): string =>
  fields
    .map(({ name, value, writer }) => `${name} = ${String(plain(value))} by ${writer}`)
    .join(", ");

const changesOf = ({ kind }: Entry): Array<string> =>
  kind.case === "edit"
    ? kind.value.changes.map(({ kind: change }) => {
        switch (change.case) {
          case "fieldSet":
            return `replaced ${String(plain(change.value.replaced))} by ${change.value.replacedWriter}`;
          case "deleted":
            return `deleted ${fieldsOf(change.value.object)}`;
          default:
            return change.case;
        }
      })
    : [kind.case];

const linesOf = (entries: ReadonlyArray<Uint8Array>) =>
  readEntries(entries).map((each) => ({
    at: each.savedAt,
    writers: each.writers.map(nameOfAuthor),
    changes: changesOf(each),
  }));

function save(core: Core, savedAt: number, ...proposals: ReadonlyArray<Proposal>) {
  const output = ask(core, decideAt(savedAt, ...proposals));

  if (output.case !== "toStore") {
    throw new Error(`the core saved nothing: ${JSON.stringify(say(output))}`);
  }

  const { expectedHead, entries } = output.value;

  ask(core, stored(expectedHead + entries.length));

  return entries;
}

function pageOf(core: Core, copy: "confirmed" | "shown") {
  const output = ask(core, read(copy));

  if (output.case !== "view" && output.case !== "shown") {
    throw new Error(`the core gave ${output.case}`);
  }

  const { objects, writers } = output.value;

  return { writers: writers.map(nameOfAuthor), objects: objects.map(fieldsOf) };
}

test("who wrote what, as in the specification", async () => {
  const core = await newCore();

  const first = save(core, 100, edit("A1/x", "ann", [create("card", { x: 1, y: 1 })]));
  const second = save(core, 100, asks("B1/x", "bot for ann", startRun()));
  const third = save(core, 100, seenUpTo(2, edit("B2/x", "bot 2/ann", [set("card", "x", 2)])));
  const fourth = save(core, 105, asks("B3/x", "bot for ann", startRun()));

  const fifth = save(
    core,
    105,
    seenUpTo(4, edit("B4/x", "bot 4/ann", [set("card", "x", 3), set("card", "z", 1)])),
  );

  expect(pageOf(core, "confirmed")).toEqual({
    writers: ["bot 4/ann", "ann"],
    objects: ["x = 3 by 1, y = 1 by 2, z = 1 by 1"],
  });

  const sixth = save(
    core,
    105,
    edit("C1/x", "ben", [set("card", "x", 4), set("card", "x", 5), remove("card")]),
  );

  expect(linesOf([first, second, third, fourth, fifth, sixth].flat())).toEqual([
    { at: 100, writers: ["ann"], changes: ["created"] },
    { at: 100, writers: ["bot 2/ann"], changes: ["runStarted"] },
    { at: 100, writers: ["bot 2/ann", "ann"], changes: ["replaced 1 by 2"] },
    { at: 105, writers: ["bot 4/ann"], changes: ["runStarted"] },
    {
      at: 105,
      writers: ["bot 4/ann", "bot 2/ann"],
      changes: ["replaced 2 by 2", "replaced null by 0"],
    },
    {
      at: 105,
      writers: ["ben", "bot 4/ann", "ann"],
      changes: ["replaced 3 by 2", "replaced 4 by 1", "deleted x = 5 by 1, y = 1 by 3, z = 1 by 2"],
    },
  ]);
});

const alike = ["bot", "bot 2/ann", "bot 3/ann", "bot 4/ben", "cat 5/ann"];

test("an author is another one when the id, the run or the person differs", async () => {
  const core = await newCore();
  const names = ["a", "b", "c", "d", "e"];

  save(core, 1, edit("A1/x", "ann", [create("card")]));
  save(
    core,
    1,
    ...["bot for ann", "bot for ann", "bot for ben", "cat for ann"].map((agent, at) =>
      asks(`S${at + 1}/x`, agent, startRun()),
    ),
  );

  for (const [at, author] of alike.entries()) {
    save(core, 1, edit(`B${at + 1}/x`, author, [set("card", names[at] ?? "", at)]));
  }

  expect(pageOf(core, "confirmed")).toEqual({
    writers: [...alike, "ann"],
    objects: ["a = 0 by 1, b = 1 by 2, c = 2 by 3, d = 3 by 4, e = 4 by 5"],
  });
  save(core, 1, edit("A2/x", "ann", [set("card", "f", 5)]));

  const again = save(core, 1, seenUpTo(11, edit("A3/x", "bot 2/ann", [remove("card")])));

  expect(linesOf(again)).toEqual([
    {
      at: 1,
      writers: ["bot 2/ann", "bot", "bot 3/ann", "bot 4/ben", "cat 5/ann", "ann"],
      changes: ["deleted a = 0 by 2, b = 1 by 1, c = 2 by 3, d = 3 by 4, e = 4 by 5, f = 5 by 6"],
    },
  ]);
});

test("a field that nobody wrote has no writer, and one that is set to nothing has one", async () => {
  const core = await newCore();

  save(core, 1, edit("A1/x", "ann", [create("card", { x: null })]));

  const entries = save(
    core,
    1,
    edit("B1/x", "bob", [set("card", "x", 1), set("card", "y", null), set("card", "y", 2)]),
  );

  expect(linesOf(entries)).toEqual([
    {
      at: 1,
      writers: ["bob", "ann"],
      changes: ["replaced null by 2", "replaced null by 0", "replaced null by 1"],
    },
  ]);
});

test("a set to the value that is already there changes the writer", async () => {
  const core = await newCore();

  tell(core, decide(edit("A1/x", "ann", [create("card", { x: 1 })])));
  tell(core, stored(1));
  tell(core, decide(edit("B1/x", "bob", [set("card", "x", 1)])));
  tell(core, stored(2));
  expect(view(core, "confirmed").whole.objects).toEqual([object("card", { x: [1, "bob"] })]);
});

test("a group that is dropped and a guess leave no writer behind", async () => {
  const core = await newCore();
  const onlyAnn = { writers: ["ann"], objects: ["x = 1 by 1"] };

  save(core, 1, edit("A1/x", "ann", [create("card", { x: 1 })]));
  save(core, 1, asks("S1/x", "bot for ann", startRun()));
  ask(core, decide(seenUpTo(2, edit("B1/x", "bot 2/ann", [set("card", "x", 2)]))));
  ask(core, dropped(3, "forget"));
  expect(pageOf(core, "confirmed")).toEqual(onlyAnn);
  ask(core, preview(seenUpTo(2, edit("B1/x", "bot 2/ann", [set("card", "x", 2)]))));
  expect(pageOf(core, "shown")).toEqual({ writers: ["bot 2/ann", "ann"], objects: ["x = 2 by 1"] });
  expect(pageOf(core, "confirmed")).toEqual(onlyAnn);
  ask(core, preview());
  expect(pageOf(core, "shown")).toEqual(onlyAnn);
});

test("each page has its own list of writers", async () => {
  const core = await newCore();
  const names = Array.from({ length: 17 }, (_, at) => `p${10 + at}`);
  const longest = "t".repeat(65_536);
  const long = { a: longest, b: longest, c: longest, d: "t".repeat(60_000) };

  saveAll(core, ...names.map((name, at) => edit(`A${at + 1}/x`, name, [create(name, long)])));
  save(core, 1, edit("B1/x", "ann", [create("a-card")]));

  const changed = [ask(core, changes(0)), ask(core, changes(0, 1))].map((output) => {
    if (output.case !== "changes") {
      throw new Error(`the core gave ${output.case}`);
    }

    return output.value;
  });

  const [first = [], second = []] = [["a-card", ...names.slice(0, 15)], names.slice(15)];

  for (const pages of [pagesOf(core, "confirmed"), changed]) {
    expect(pages.map(({ objects }) => objects.map(({ id }) => id))).toEqual([first, second]);
    expect(pages.map(({ writers }) => writers.map(nameOfAuthor))).toEqual([
      ["ann", ...first.slice(1)],
      second,
    ]);
    expect(
      pages.map(({ objects }) =>
        objects.map(({ fields }) => fields.map(({ writer }) => writer).join()),
      ),
    ).toEqual([
      [
        "",
        ...names.slice(0, 15).map((_, at) =>
          Array(4)
            .fill(at + 2)
            .join(),
        ),
      ],
      ["1,1,1,1", "2,2,2,2"],
    ]);
  }

  saveAll(core, ...names.map((name, at) => edit(`B${at + 2}/x`, "ann", [remove(name)])));
  expect(pageOf(core, "confirmed")).toEqual({ writers: ["ann"], objects: [""] });
});

async function play(times: ReadonlyArray<number>) {
  const core = await newCore();

  const entries = times.flatMap((time, at) =>
    save(
      core,
      time,
      edit(`A${at + 1}/x`, "ann", [create(`a${at}`)]),
      edit(`B${at + 1}/x`, "bob", [create(`b${at}`)]),
      edit(`C${at + 1}/x`, "bob", [remove("none")]),
    ),
  );

  return { core, entries };
}

test("every entry of a group has its time, and no answer depends on it", async () => {
  const [last, first] = [Number.MAX_SAFE_INTEGER, 1];
  const back = await play([500, last, first, 400]);
  const same = await play([500, 500, 500, 500]);
  const loaded = await newCore();

  expect(linesOf(back.entries).map(({ at }) => at)).toEqual([
    ...[500, 500, last, last],
    ...[first, first, 400, 400],
  ]);
  expect(view(back.core, "confirmed")).toEqual(view(same.core, "confirmed"));
  expect(tell(loaded, load(0, ...back.entries))).toBe("nothing");
  expect(shown(loaded)).toEqual(shown(back.core));
});

const card = object("card", { x: [1, "ann"], y: [2, "bot 2/ann"], z: [3, "ann"] });
const right = entry("C1/x", "cat", [deleted(card)]);

const twice = entry("C1/x", "cat", [
  fieldSet("card", "x", 4, 1, "ann"),
  fieldSet("card", "x", 5, 4, "cat"),
]);

async function withCard(): Promise<Core> {
  const core = await newCore();

  const log = [
    entry("A1/x", "ann", [created("card", { x: 1, z: 3 })]),
    started("S1/x", "bot 2/ann"),
    entry("B1/x", "bot 2/ann", [fieldSet("card", "y", 2, null)]),
  ];

  expect(tell(core, load(0, ...log.map(bytesOf)))).toBe("nothing");

  return core;
}

const by = (names: ReadonlyArray<string>, whole: Entry = right): Entry => ({
  ...whole,
  writers: names.map(authorOf),
});

const numbered = (names: ReadonlyArray<string>, ...numbers: ReadonlyArray<number>): Entry => {
  const list = [...numbers];

  const change = deleted({ ...card, fields: card.fields.map((field) => ({ ...field })) })(
    () => list.shift() ?? 0,
  );

  return by(names, {
    ...right,
    kind:
      right.kind.case === "edit"
        ? { case: "edit", value: { ...right.kind.value, changes: [change] } }
        : right.kind,
  });
};

const bot = "bot 2/ann";

test.for<[string, Entry]>([
  ["nobody on its list", by([])],
  ["a number that is not on the list", numbered(["cat", "ann", bot], 2, 3, 4, 2, 2)],
  ["a writer twice", numbered(["cat", "ann", bot, "ann"], 2, 3, 4, 2, 2)],
  ["a writer whom nothing names", by(["cat", "ann", bot, "dan"])],
  ["its writers in another order", numbered(["cat", bot, "ann"], 3, 2, 3, 3, 3)],
  ["the author a second time", by(["cat", "ann", "cat"], entryWithSecondAuthor())],
  ["another replaced writer", by(["cat", "bob", bot])],
  ["another run", by(["cat", "ann", "bot 8/ann"])],
  ["another person", by(["cat", "ann", "bot 2/ben"])],
  ["an agent without its run and person", by(["cat", "ann", "bot"])],
  ["a kind that nobody knows", { ...right, kind: { case: "unknown" } }],
])("an entry with %s does not fit, and nothing of it stays", async ([, wrong]) => {
  const core = await withCard();
  const before = view(core, "confirmed");

  expect(brief(core, load(3, bytesOf(wrong)))).toBe("fault badEntry");
  expect(view(core, "confirmed")).toEqual(before);
  expect(tell(core, load(3, bytesOf(right)))).toBe("nothing");
});

function entryWithSecondAuthor(): Entry {
  const [first, second] = [
    fieldSet("card", "x", 4, 1, "ann")(() => 2),
    fieldSet("card", "x", 5, 4, "cat")(() => 3),
  ];

  return twice.kind.case === "edit"
    ? { ...twice, kind: { case: "edit", value: { ...twice.kind.value, changes: [first, second] } } }
    : twice;
}

function swapped(bytes: Uint8Array, before: ReadonlyArray<number>, after: ReadonlyArray<number>) {
  const at = Buffer.from(bytes).indexOf(Buffer.from(before));

  if (at < 0) {
    throw new Error("the entry does not have these bytes");
  }

  return Uint8Array.from([...bytes.slice(0, at), ...after, ...bytes.slice(at + before.length)]);
}

const text = (letters: string): Array<number> => [letters.length, ...Buffer.from(letters)];

const writer = (agent: ReadonlyArray<number>): Array<number> => {
  const parts = [0x0a, ...text("bot"), 0x12, agent.length, ...agent];

  return [0x12, parts.length, ...parts];
};

const [run, person] = [
  [0x08, 1],
  [0x12, ...text("ann")],
];

const time = [0x18, 0xe8, 0x07];

const decideInput = (group: ReadonlyArray<number>): Uint8Array =>
  Uint8Array.from([0x12, group.length, ...group]);

const tooLate = [0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x10];

test.for<[string, ReadonlyArray<number>, ReadonlyArray<number>]>([
  ["no time", time, []],
  ["the time 0", time, [0x18, 0]],
  ["a time above the last number", time, [0x18, ...tooLate]],
  ["an agent without a run", writer([...run, ...person]), writer(person)],
  ["an agent in run 0", writer([...run, ...person]), writer([0x08, 0, ...person])],
  ["an agent without a person", writer([...run, ...person]), writer(run)],
  ["an agent for an empty person", writer([...run, ...person]), writer([...run, 0x12, 0])],
])("an entry whose bytes have %s does not fit", async ([, before, after]) => {
  const core = await newCore();
  const good = bytesOf(started("A1/x", "bot 1/ann"));

  expect(brief(core, load(0, swapped(good, before, after)))).toBe("fault badEntry");
  expect(brief(core, load(0, good))).toBe("nothing");
});

test.for<[string, ReadonlyArray<number>]>([
  ["no time", []],
  ["the time 0", [0x10, 0]],
  ["a time above the last number", [0x10, ...tooLate]],
])("a group with %s is unreadable", async ([, bytes]) => {
  const core = await newCore();
  const good = [0x10, 0xe8, 0x07];
  const unreadable = [0x30, 6];

  expect([...core.step(decideInput(bytes))]).toEqual(unreadable);
  expect([...core.step(decideInput(good))]).toEqual([0x0a, 0]);
});

test("an unknown field of a writer in a stored entry is ignored and not stored again", async () => {
  const core = await newCore();
  const strange = new Uint8Array([0xf8, 0x07, 0x01]);

  const newer = {
    ...entry("A1/x", "ann", [created("card", { x: 1 })]),
    writers: [{ id: "ann", unknown: strange }],
  };

  expect(tell(core, load(0, bytesOf(newer)))).toBe("nothing");
  expect(tell(core, decide(edit("B1/x", "bob", [set("card", "x", 2)])))).toEqual({
    after: 1,
    toStore: [entry("B1/x", "bob", [fieldSet("card", "x", 2, 1, "ann")])],
  });
});

const nameOf = (at: number): string => `f${String(at).padStart(3, "0")}`;

const [agent, person64] = [(at: number) => String(at).padStart(64, "w"), "p".repeat(64)];
const long = (at: number): string => `${agent(at)} ${at + 2}/${person64}`;

test("an entry names 4,001 writers with the longest ids, and none of them counts for its size", async () => {
  const core = await newCore();
  const cards = ["a", "b", "c", "d"];
  const [perCard, group] = [1000, 250];

  save(
    core,
    1,
    edit(
      "A1/x",
      "ann",
      cards.map((id) => create(id)),
    ),
  );

  const starts = Array.from({ length: cards.length * perCard }, (_, at) =>
    asks(`S${at + 1}/x`, `${agent(at)} for ${person64}`, startRun(), at + 1),
  );

  const edits = cards.flatMap((id, card) =>
    Array.from({ length: perCard }, (_, at) => {
      const number = card * perCard + at;

      return edit(`B${number + 1}/x`, long(number), [set(id, nameOf(at), 0)], number + 1);
    }),
  );

  const log: Array<Uint8Array> = [];

  for (const all of [starts, edits]) {
    for (let from = 0; from < all.length; from += group) {
      log.push(...save(core, 1, ...all.slice(from, from + group)));
    }
  }

  const empty = 1024 + cards.length * (512 + 1 + 4 + perCard * (256 + 4));
  const filler = maxSize.entry - empty - (512 + 1 + 4);

  expect(filler).toBeGreaterThan(0);

  const drop = (size: number) => [
    ...cards.map((id) => remove(id)),
    create("e", {}, "card"),
    set("e", "x", "t".repeat(size - 256 - 1 - 1)),
  ];

  expect(brief(core, decide(edit("C1/x", "ann", drop(filler + 1))))).toBe(
    "C1 refused editTooLarge",
  );

  const output = ask(core, decide(edit("C2/x", "ann", drop(filler))));

  expect(output.case).toBe("toStore");

  const [last = new Uint8Array()] = output.case === "toStore" ? output.value.entries : [];
  const [{ writers } = { writers: [] }] = linesOf([last]);

  ask(core, stored(starts.length + edits.length + 2));
  expect(writers).toEqual(["ann", ...edits.map((_, at) => long(at))]);

  const later = await newCore();

  expect(
    brief(
      later,
      load(
        0,
        bytesOf(
          entry(
            "A1/x",
            "ann",
            cards.map((id) => created(id)),
          ),
        ),
      ),
    ),
  ).toBe("nothing");
  expect(brief(later, load(1, ...log, last))).toBe("nothing");
  expect(shown(later)).toEqual(shown(core));
});
