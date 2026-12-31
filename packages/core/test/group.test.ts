import { expect, test } from "vite-plus/test";

import { ask, type Core, type CoreInputKind } from "../src/core.ts";
import {
  asks,
  brief,
  bytesOf,
  create,
  created,
  decide,
  dropped,
  edit,
  entry,
  type Fields,
  load,
  move,
  newCore,
  remove,
  set,
  setOrder,
  setPoint,
  started,
  stored,
  undoRun,
} from "./words.ts";

const largest = 262_144;

function cardOf(id: string, size: number): Fields {
  const names = ["a", "b", "c", "d"];
  const text = size - 512 - id.length - "card".length - names.length * 257;
  const each = Math.ceil(text / names.length);

  return Object.fromEntries(
    names.map((name, at) => [name, "t".repeat(Math.min(each, text - at * each))]),
  );
}

const numbers = (count: number) => Array.from({ length: count }, (_, at) => at + 1);

async function holding(sizes: ReadonlyArray<number>): Promise<Core> {
  const core = await newCore();

  sizes.forEach((size, at) => {
    const id = `c${at + 1}`;

    ask(core, load(at, bytesOf(entry(`S${at + 1}/s`, "ann", [created(id, cardOf(id, size))]))));
  });

  return core;
}

function taken(core: Core, input: CoreInputKind): [ReadonlyArray<number>, number] {
  const said = ask(core, input);

  switch (said.case) {
    case "toStore":
      return [said.value.decided.map(({ editNumber }) => editNumber), said.value.entries.length];
    case "released":
      return [said.value.answers.map(({ editNumber }) => editNumber), 0];
    default:
      throw new Error(`the core gave ${said.case}`);
  }
}

const deletes = (count: number) =>
  numbers(count).map((at) => edit(`B${at}/x`, "ann", [remove(`c${at}`)]));

const note = edit("B18/x", "ann", [create("note")]);

test.for([
  [107_904, 17],
  [107_905, 16],
] as const)(
  "a group whose last card has %i bytes takes %i edits, as in the specification",
  async ([last, count]) => {
    const core = await holding([...numbers(15).map(() => largest), 200_000, last]);

    expect(taken(core, decide(...deletes(17), note))).toEqual([numbers(count), count]);
    expect(brief(core, stored(17 + count))).toBe(
      numbers(count)
        .map((at) => `B${at} saved at ${17 + at}`)
        .join(", "),
    );
    expect(taken(core, decide(note))).toEqual([[18], 1]);
  },
);

test("an edit that would be too much work goes alone, and nothing goes with it", async () => {
  const core = await holding(numbers(40).map(() => largest));
  const all = numbers(40).map((at) => set(`c${at}`, "a", "short"));

  expect(taken(core, decide(edit("B1/x", "ann", all), note))).toEqual([[1], 0]);
});

test("a refused edit counts, and a card counts once in a group", async () => {
  const core = await holding(numbers(33).map(() => largest));
  const one = numbers(50).map((at) => edit(`B${at}/x`, "ann", [set("c1", "a", `short ${at}`)]));

  const wrong = numbers(33).map((at) =>
    edit(`C${at}/x`, "ann", [set(`c${at}`, "x", 1), remove("no")]),
  );

  expect(taken(core, decide(...one))).toEqual([numbers(50), 50]);
  ask(core, dropped(83, "forget"));
  expect(taken(core, decide(...wrong))).toEqual([numbers(32), 0]);
});

test("an undo counts every card of its run before it opens one", async () => {
  const core = await holding(numbers(33).map(() => largest - 1000));

  ask(core, load(33, bytesOf(started("P1/p", "bot 34/ann"))));
  ask(
    core,
    decide(
      edit(
        "P2/p",
        "bot 34/ann",
        numbers(33).map((at) => ({ ...set(`c${at}`, "x", at), seenUpTo: 34 })),
      ),
    ),
  );
  ask(core, stored(35));
  expect(taken(core, decide(note, asks("C1/c", "ben", undoRun(34))))).toEqual([[18], 1]);
  ask(core, stored(36));
  expect(
    taken(
      core,
      decide(asks("C1/c", "ben", undoRun(34)), edit("B19/x", "ann", [set("c1", "x", 1)])),
    ),
  ).toEqual([[1], 1]);
});

test.for([
  ["place", (id: string) => move(id, { order: "90" })],
  ["point", (id: string) => setPoint(id, 7)],
  ["order", (id: string) => setOrder(id, "90")],
] as const)("a new %s counts the card that it changes", async ([, change]) => {
  const core = await holding(numbers(33).map(() => largest));
  const all = numbers(33).map((at) => edit(`B${at}/x`, "ann", [change(`c${at}`)]));

  expect(taken(core, decide(...all))).toEqual([numbers(31), 31]);
});

test("an undo of a run that is not there counts nothing", async () => {
  const core = await holding(numbers(33).map(() => largest - 1000));
  const bot = "bot 34/ann";

  ask(core, load(33, bytesOf(started("P1/p", bot))));
  ask(
    core,
    decide(
      edit(
        "P2/p",
        bot,
        numbers(33).map((at) => ({ ...set(`c${at}`, "x", at), seenUpTo: 34 })),
      ),
    ),
  );
  ask(core, stored(35));
  expect(
    taken(
      core,
      decide(edit("P3/p", bot, [create("more")]), asks("C1/c", "ben", undoRun(33)), note),
    ),
  ).toEqual([[3, 1, 18], 2]);
});

test("a second undo in a full group adds no work and gets the position of the first", async () => {
  const emptyRun = 1024 + 2 * 160;
  const core = await holding([...numbers(31).map(() => largest), largest - emptyRun]);
  ask(core, load(32, bytesOf(started("P1/p", "bot 33/ann"))));
  const cards = numbers(32).map((at) => remove(`c${at}`));
  const refused = edit("B1/b", "ann", [remove("none"), ...cards]);
  const first = asks("C2/c", "ben", undoRun(33));
  const second = asks("D3/d", "ann", undoRun(33));

  expect(taken(core, decide(refused, first, second, note))).toEqual([[1, 2, 3, 18], 2]);
  expect(brief(core, stored(35))).toBe(
    "B1 refused objectMissing, C2 saved at 34, D3 undone at 34, B18 saved at 35",
  );
});

test("a dropped group answers only the edits that it took", async () => {
  const core = await holding(numbers(17).map(() => largest));

  taken(core, decide(...deletes(17)));
  expect(taken(core, dropped(33, "tooLarge"))).toEqual([numbers(16), 0]);
});
