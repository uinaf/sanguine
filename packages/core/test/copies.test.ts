import type { Entry } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { ask, type Core } from "../src/core.ts";
import {
  brief,
  bytesOf,
  create,
  created,
  decide,
  deleted,
  edit,
  entry,
  fieldSet,
  idsOf,
  load,
  measure,
  newCore,
  object,
  pagesOf,
  preview,
  read,
  remove,
  set,
  shown,
  stored,
  tell,
  view,
  withEdit,
} from "./words.ts";

const card = entry("A1/x", "ann", [created("card", { b: 1, a: null })]);
const cardNow = object("card", { a: [null, "ann"], b: [1, "ann"] });

async function withCard(): Promise<Core> {
  const core = await newCore();

  expect(tell(core, load(0, bytesOf(card)))).toBe("nothing");

  return core;
}

test.for<[string, Entry]>([
  ["no change", entry("B1/y", "bot", [])],
  ["another format", entry("B1/y", "bot", [deleted(cardNow)], 1)],
  ["a number that is saved", entry("A1/x", "ann", [fieldSet("card", "c", 1, null)])],
  ["an object that exists", entry("B1/y", "bot", [created("card")])],
  ["a replaced value that is wrong", entry("B1/y", "bot", [fieldSet("card", "b", 2, 9, "ann")])],
  [
    "a replaced value of another kind",
    entry("B1/y", "bot", [fieldSet("card", "a", 2, false, "ann")]),
  ],
  [
    "a writer that is wrong",
    entry("B1/y", "bot", [
      fieldSet("card", "a", 2, null, "ann"),
      fieldSet("card", "b", 2, 1, "bot"),
    ]),
  ],
  [
    "a writer that is absent",
    entry("B1/y", "bot", [fieldSet("card", "a", 2, null), fieldSet("card", "b", 2, 1, "ann")]),
  ],
  ["a writer that nobody was", entry("B1/y", "bot", [fieldSet("card", "c", 2, null, "bot")])],
  [
    "a deleted object without a field",
    entry("B1/y", "bot", [deleted(object("card", { b: [1, "ann"] }))]),
  ],
  [
    "a deleted object without its last field",
    entry("B1/y", "bot", [deleted(object("card", { a: [null, "ann"] }))]),
  ],
  [
    "a deleted object with its fields in another order",
    entry("B1/y", "bot", [deleted(object("card", { b: [1, "ann"], a: [null, "ann"] }))]),
  ],
  [
    "a deleted object of another type",
    entry("B1/y", "bot", [deleted({ ...cardNow, type: "note" })]),
  ],
  [
    "a deleted object with another writer",
    entry("B1/y", "bot", [deleted(object("card", { a: [null, "ann"], b: [1, "bot"] }))]),
  ],
  [
    "a deleted object with another value",
    entry("B1/y", "bot", [deleted(object("card", { a: [null, "ann"], b: [2, "ann"] }))]),
  ],
  [
    "a change of an unknown kind",
    entry("B1/y", "bot", [
      () => ({ kind: { case: "unknown" }, unknown: new Uint8Array([0xf8, 0x07, 0x01]) }),
    ]),
  ],
])("an entry with %s does not fit, and nothing before it stays", async ([, wrong]) => {
  const core = await withCard();
  const before = view(core, "confirmed").whole;
  const good = entry("C1/z", "bot", [created("other")]);

  expect(tell(core, load(1, bytesOf(good), bytesOf(wrong)))).toBe("fault badEntry");
  expect(idsOf(view(core, "confirmed").whole)).toEqual(["card"]);
  expect(view(core, "confirmed").whole).toEqual(before);
  expect(tell(core, load(1, bytesOf(good)))).toBe("nothing");
});

test("the entry that the wrong ones resemble fits", async () => {
  const core = await withCard();

  expect(
    tell(
      core,
      load(
        1,
        bytesOf(entry("B1/y", "bot", [fieldSet("card", "a", 2, null, "ann")])),
        bytesOf(entry("B2/y", "bot", [deleted(object("card", { a: [2, "bot"], b: [1, "ann"] }))])),
      ),
    ),
  ).toBe("nothing");
  expect(view(core, "confirmed").whole).toMatchObject({
    head: 3,
    objects: [],
    deletedIds: ["card"],
  });
});

test("an unknown field in a stored entry is ignored and not stored again", async () => {
  const core = await newCore();
  const strange = new Uint8Array([0xf8, 0x07, 0x01]);

  const newer: Entry = {
    ...entry("A1/x", "ann", [
      () => ({
        kind: {
          case: "created",
          value: {
            ...{ objectId: "card", type: "card", fields: [], unknown: strange },
            ...{ place: { parentId: "", order: Uint8Array.of(0x80) }, point: { x: 0, y: 0 } },
          },
        },
      }),
    ]),
    unknown: strange,
  };

  expect(tell(core, load(0, bytesOf(newer)))).toBe("nothing");
  expect(tell(core, decide(edit("B1/y", "bot", [remove("card")])))).toEqual({
    after: 1,
    toStore: [entry("B1/y", "bot", [deleted(object("card"))])],
  });
});

const late = (name: string, head: number, oldestOpenEdit: number) =>
  load(head, bytesOf(withEdit(entry(name, "ann", [created(`card ${name}`)]), { oldestOpenEdit })));

test("a number that was refused does not load, and no floor that sinks or is above its edit", async () => {
  const core = await newCore();

  tell(core, decide(edit("A5/x", "ann", [remove("none")], 3)));
  expect(tell(core, late("A5/x", 0, 1)), "refused").toBe("fault badEntry");
  expect(tell(core, late("A2/x", 0, 2)), "a refusal moves no floor").toBe("nothing");
  tell(core, decide(edit("A7/x", "ann", [create("card")], 4)));
  tell(core, stored(2));

  for (const [name, oldest, answer] of [
    ["A3/x", 3, "fault badEntry"],
    ["A8/x", 3, "fault badEntry"],
    ["A8/x", 9, "fault badEntry"],
    ["A8/x", 4, "nothing"],
    ["B1/x", 1, "nothing"],
  ] as const) {
    const { head } = view(core, "confirmed").whole;

    expect(tell(core, late(name, head, oldest)), `${name} from ${oldest}`).toBe(answer);
  }
});

test("objects and deleted ids are in byte order, not in the order of JavaScript", async () => {
  const core = await newCore();
  const ids = ["\u{1f600}", "\uffee", "b", "a", "ab"];
  const sorted = ["a", "ab", "b", "\uffee", "\u{1f600}"];

  expect(ids.toSorted()).not.toEqual(sorted);
  tell(
    core,
    decide(
      edit(
        "A1/x",
        "ann",
        ids.map((id) => create(id)),
      ),
    ),
  );
  tell(core, stored(1));
  expect(view(core, "confirmed").whole.objects.map(({ id }) => id)).toEqual(sorted);
  tell(core, decide(edit("A2/x", "ann", [remove("b"), remove("\uffee"), remove("a")])));
  expect(view(core, "decided").whole.deletedIds).toEqual(["a", "b", "\uffee"]);
  expect(view(core, "decided").whole.objects.map(({ id }) => id)).toEqual(["ab", "\u{1f600}"]);
  expect(view(core, "confirmed").whole.deletedIds).toEqual([]);
});

test("a preview shows open edits and changes nothing that lasts", async () => {
  const core = await withCard();
  const before = view(core, "confirmed").whole;

  const guess = preview(
    edit("A1/x", "ann", [create("card")]),
    edit("A2/x", "ann", [set("card", "b", 2)]),
    edit("A3/x", "ann", [remove("none")]),
    edit("A4/x", "ann", [create("new")]),
  );

  tell(core, guess);
  expect(shown(core)).toEqual({ card: { a: null, b: 2 }, new: {} });
  expect(idsOf(view(core, "decided").whole)).toEqual(["card"]);
  expect(view(core, "confirmed").whole).toEqual(before);
  expect(view(core, "decided").whole).toEqual(before);
  tell(core, preview(edit("A2/x", "ann", [remove("card")])));
  expect(shown(core)).toEqual({});
  expect(tell(core, load(1))).toBe("nothing");
  expect(shown(core)).toEqual({ card: { a: null, b: 1 } });
  tell(core, guess);
  expect(tell(core, decide(edit("A2/x", "ann", [set("card", "b", 3)])))).toMatchObject({
    after: 1,
  });
  expect(shown(core)).toEqual({ card: { a: null, b: 1 } });
  expect(tell(core, guess)).toBe("fault batchOpen");
  expect(tell(core, load(1))).toBe("fault batchOpen");
  tell(core, stored(2));
  expect(shown(core)).toEqual({ card: { a: null, b: 3 } });
});

test("the log gives the same canvas again", async () => {
  const core = await newCore();
  const log: Array<Uint8Array> = [];

  for (const group of [
    decide(edit("A1/x", "ann", [create("card", { x: 1 })]), edit("B1/x", "bot", [create("note")])),
    decide(
      edit("A2/x", "ann", [set("card", "x", 2), set("card", "x", 3)], 2),
      edit("B2/x", "bot", [remove("note"), create("last", { z: "z", a: true })]),
    ),
  ]) {
    ask(core, group);

    const head = view(core, "decided").whole.head;
    const sent = ask(core, stored(head));

    if (sent.case === "released") {
      log.push(...(sent.value.toSend?.entries ?? []));
    }
  }

  const again = await newCore();
  const { head, objects, deletedIds } = view(core, "confirmed").whole;

  expect(tell(again, load(0, ...log))).toBe("nothing");
  expect(head).toBe(4);
  expect(objects).toEqual([
    object("card", { x: [3, "ann"] }),
    object("last", { a: [true, "bot"], z: ["z", "bot"] }, "card", "bot"),
  ]);
  expect(view(again, "confirmed").whole).toMatchObject({ head, objects, deletedIds });
  expect(view(again, "confirmed").whole.clients).toMatchObject([
    { clientId: "A", floor: 2, settled: [{ number: 2 }] },
    { clientId: "B", floor: 1, settled: [{ number: 1 }, { number: 2 }] },
  ]);
  expect(view(again, "confirmed").whole).toEqual(view(core, "confirmed").whole);
});

const large = (id: string) => create(id, { a: "a".repeat(65_536), b: "b".repeat(65_536) });

function saveMany(core: Core, client: string, count: number, head: number): void {
  for (let first = 0; first < count; first += 250) {
    const some = Array.from({ length: 250 }, (_, index) => {
      const at = first + index;
      const change = at === 0 ? created("z", { x: 0 }) : fieldSet("z", "x", at, at - 1, "bot");

      return bytesOf(entry(`${client}${at + 1}/x`, "bot", [change]));
    });

    expect(tell(core, load(head + first, ...some))).toBe("nothing");
  }
}

async function withManyPages(): Promise<{ core: Core; ids: Array<string>; gone: Array<string> }> {
  const core = await newCore();
  const ids = Array.from({ length: 60 }, (_, index) => `o${String(index).padStart(2, "0")}`);
  const gone = Array.from({ length: 60_000 }, (_, index) => `x${String(index).padStart(5, "0")}`);

  for (let index = 0; index < ids.length; index += 2) {
    ask(core, decide(edit(`A${index + 1}/x`, "ann", ids.slice(index, index + 2).map(large))));
    ask(core, stored(index / 2 + 1));
  }

  for (let index = 0; index < gone.length; index += 1000) {
    const some = gone.slice(index, index + 1000);

    ask(
      core,
      decide(
        edit(
          `B${index + 1}/x`,
          "bot",
          some.flatMap((id) => [create(id), remove(id)]),
        ),
      ),
    );
    ask(core, stored(30 + index / 1000 + 1));
  }

  saveMany(core, "C", 100_000, 90);

  return { core, ids: [...ids, "z"], gone };
}

test("a large copy comes in pages, whole and in order", async () => {
  const { core, ids, gone } = await withManyPages();

  expect(
    measure(core, "confirmed").filter((page) => page !== "fits"),
    "the pages above the limit",
  ).toEqual([]);

  const { pages, whole } = view(core, "confirmed");

  expect(pages).toBeGreaterThan(4);
  expect(whole.head).toBe(100_090);
  expect(whole.objects.map(({ id }) => id)).toEqual(ids);
  expect(whole.deletedIds).toEqual(gone);
  expect(whole.clients.map(({ clientId }) => clientId)).toEqual(["A", "B", "C"]);

  const settled = new Set(whole.clients[2]?.settled.map(({ number }) => number));
  const numbers = Array.from({ length: 100_000 }, (_, index) => index + 1);

  expect(
    numbers.filter((number) => !settled.has(number)),
    "the numbers that no page has",
  ).toEqual([]);
  expect(whole.clients[2]?.settled.map(({ number }) => number)).toEqual(numbers);
  expect(Object.keys(shown(core))).toEqual(ids);

  const interrupted = "fault readInterrupted";

  const start = () => {
    expect(ask(core, read("confirmed"))).toMatchObject({ case: "view", value: { more: true } });
  };

  start();
  expect(brief(core, read("confirmed", 2))).toBe(interrupted);
  expect(brief(core, read("confirmed", 1))).toBe(interrupted);
  start();
  expect(brief(core, read("decided", 1))).toBe(interrupted);
  start();
  expect(brief(core, stored(1))).toBe("fault noBatch");
  expect(brief(core, read("confirmed", 1))).toBe(interrupted);
  start();
  start();
  expect(ask(core, read("confirmed", 1)).case).toBe("view");
  expect(brief(core, read("confirmed", 1))).toBe(interrupted);
  view(core, "confirmed");
  expect(brief(core, read("confirmed", pages))).toBe(interrupted);
}, 60_000);

const isLate = (index: number) => index % 1000 === 7;

const drop = (number: number, ids: ReadonlyArray<string>) =>
  edit(
    `A${number}/x`,
    "ann",
    ids.flatMap((id) => [create(id), remove(id)]),
  );

test("deleted ids of an open group stand between the others, also on the second page", async () => {
  const core = await newCore();
  const all = Array.from({ length: 80_000 }, (_, index) => `x${String(index).padStart(5, "0")}`);
  const before = all.filter((_, index) => !isLate(index));

  const groups = [0, 1].map((group) =>
    Array.from({ length: 40 }, (_, at) => {
      const from = (group * 40 + at) * 1000;

      return drop(group * 40 + at + 1, before.slice(from, from + 1000));
    }).filter(({ edit: { changes } }) => changes.length > 0),
  );

  let head = 0;

  for (const group of groups) {
    ask(core, decide(...group));
    head += group.length;
    ask(core, stored(head));
  }

  ask(
    core,
    decide(
      drop(
        900,
        all.filter((_, index) => isLate(index)),
      ),
    ),
  );

  const wrongIn = (copy: "confirmed" | "decided", ids: ReadonlyArray<string>) => {
    const pages = pagesOf(core, copy).map(({ deletedIds }) => deletedIds);
    const got = pages.flat();

    return {
      pages: pages.filter((page) => page.length > 0).length,
      count: got.length,
      wrong: got.filter((id, index) => id !== ids[index]).slice(0, 3),
    };
  };

  expect(measure(core, "decided")).toEqual(["fits", "fits"]);
  expect(wrongIn("decided", all)).toEqual({ pages: 2, count: 80_000, wrong: [] });
  expect(wrongIn("confirmed", before)).toEqual({ pages: 2, count: before.length, wrong: [] });
}, 60_000);

test("a client that needs two pages has its floor on both", async () => {
  const core = await newCore();
  const [long, rest] = ["a".repeat(65_536), "a".repeat(63_000)];

  const objects = Array.from({ length: 15 }, (_, index) =>
    edit(
      `A${index + 2}/x`,
      "ann",
      [create(`o${index}`, { a: long, b: long, c: long, d: rest })],
      2,
    ),
  );

  tell(core, decide(...objects));
  tell(core, stored(15));

  for (let first = 17; first < 2017; first += 250) {
    tell(
      core,
      decide(
        ...Array.from({ length: 250 }, (_, index) => edit(`A${first + index}/x`, "ann", [], 2)),
      ),
    );
  }

  const floors = pagesOf(core, "confirmed").flatMap(({ clients }) =>
    clients.map(({ clientId, floor }) => `${clientId} from ${floor}`),
  );

  expect(floors.length, "the pages that have the client").toBeGreaterThan(1);
  expect(floors).toEqual(floors.map(() => "A from 2"));
});

test("the settled numbers behind many deleted ids take only the room that is left", async () => {
  const core = await newCore();
  const ids = Array.from({ length: 57_000 }, (_, index) => String(index).padStart(64, "0"));

  for (let at = 0; at < 114; at += 1) {
    ask(core, decide(drop(at + 1, ids.slice(at * 500, at * 500 + 500))));
    ask(core, stored(at + 1));
  }

  saveMany(core, "B", 20_000, 114);

  expect(measure(core, "confirmed")).toEqual(["fits", "fits"]);

  const { whole } = view(core, "confirmed");

  expect(whole.deletedIds).toEqual(ids);
  expect(whole.clients.map(({ settled }) => settled.length)).toEqual([114, 20_000]);
}, 60_000);

test("deleted ids behind objects that leave room for none, one or two of them", async () => {
  const core = await newCore();
  const long = "a".repeat(65_536);
  const gone = ["x1", "x2", "x3"];
  let head = 0;

  const save = (changes: Parameters<typeof edit>[2]) => {
    head += 1;
    ask(core, decide(edit(`A${head}/x`, "ann", changes, head)));
    ask(core, stored(head));
  };

  for (let index = 0; index < 15; index += 1) {
    save([create(`o${index + 10}`, { a: long, b: long, c: long, d: "d".repeat(63_000) })]);
  }

  save([create("o9", { a: "a".repeat(30_000), b: "" })]);
  save(gone.flatMap((id) => [create(id), remove(id)]));

  let fits = 0;
  let tooLong = 65_536;

  while (tooLong - fits > 1) {
    const middle = Math.floor((fits + tooLong) / 2);

    save([set("o9", "b", "b".repeat(middle))]);

    if (pagesOf(core, "confirmed")[0]?.objects.length === 16) {
      fits = middle;
    } else {
      tooLong = middle;
    }
  }

  const onFirstPage = new Set<number | undefined>();

  for (let less = 0; less <= 240; less += 10) {
    save([set("o9", "b", "b".repeat(fits - less))]);

    const pages = pagesOf(core, "confirmed");

    onFirstPage.add(pages[0]?.deletedIds.length);
    expect(pages.flatMap(({ deletedIds }) => deletedIds)).toEqual(gone);
  }

  expect([...onFirstPage]).toEqual([0, 1, 2, 3]);
}, 60_000);

test("an empty copy has one empty page", async () => {
  const core = await newCore();

  expect(ask(core, read("confirmed"))).toEqual({
    case: "view",
    value: { head: 0, objects: [], deletedIds: [], clients: [], more: false, writers: [] },
  });
  expect(ask(core, read("shown"))).toEqual({
    case: "shown",
    value: { objects: [], more: false, writers: [] },
  });
});
