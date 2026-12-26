import { decodeCoreOutput, encodeCoreInput } from "../gen/core.ts";
import { expect, test } from "vite-plus/test";

import { ask, type Core } from "../src/core.ts";
import {
  bareCore,
  create,
  decide,
  edit,
  entry,
  fieldSet,
  newCore,
  type Plain,
  pagesOf,
  plain,
  readEntries,
  set,
  stored,
  tell,
  withNames,
} from "./words.ts";

function fieldsOf(core: Core) {
  try {
    return pagesOf(core, "confirmed")
      .flatMap(withNames)
      .flatMap(({ fields }) => fields)
      .map(({ name, value, writer }) => [name, plain(value), writer]);
  } catch (error) {
    if (Error.isError(error) && error.name === "CoreTrapped") {
      return "the core stopped";
    }

    throw error;
  }
}

function saver(core: Core) {
  let head = 0;

  return (author: string, ...changes: Parameters<typeof edit>[2]) => {
    head += 1;
    ask(core, decide(edit(`A${head}/x`, author, changes, head)));
    ask(core, stored(head));
  };
}

test.for<[string, Plain]>([
  ["nothing", null],
  ["false", false],
  ["true", true],
  ["zero", 0],
  ["the largest number of one byte", 127],
  ["the smallest number of two bytes", 128],
  ["the largest number", Number.MAX_SAFE_INTEGER],
  ["the number before zero", -1],
  ["the smallest number", Number.MIN_SAFE_INTEGER],
  ["an empty text", ""],
  ["a text with other letters", "é € 🩸"],
  ["a text of 200 letters", "t".repeat(200)],
  ["the longest text", "t".repeat(65_536)],
  ["no bytes", Uint8Array.of()],
  ["200 bytes", new Uint8Array(200).fill(255)],
])("a confirmed object keeps %s, and the field after it", async ([, content]) => {
  const core = await newCore();
  const save = saver(core);

  save("ann", create("card", { a: content, b: 7 }));
  expect(fieldsOf(core)).toEqual([
    ["a", content, "ann"],
    ["b", 7, "ann"],
  ]);
  save("bob", set("card", "b", content));
  expect(fieldsOf(core)).toEqual([
    ["a", content, "ann"],
    ["b", content, "bob"],
  ]);
});

test("a text may grow and shrink", async () => {
  const core = await newCore();
  const save = saver(core);

  save("ann", create("card", { a: "", b: "end" }));

  for (const length of [1, 127, 128, 129, 16_383, 16_384, 0, 40]) {
    save("ann", set("card", "a", "t".repeat(length)));

    expect(fieldsOf(core)).toEqual([
      ["a", "t".repeat(length), "ann"],
      ["b", "end", "ann"],
    ]);
  }
});

test("each field keeps its writer when others lose their last field", async () => {
  const core = await newCore();
  const save = saver(core);
  const names = Array.from({ length: 300 }, (_, at) => `f${String(at).padStart(3, "0")}`);
  const fields = names.map((name, at) => [name, at, `p${at}`]);

  save("ann", create("card", Object.fromEntries(names.map((name) => [name, 0]))));

  for (const [at, name] of names.entries()) {
    save(`p${at}`, set("card", name, at));
  }

  expect(fieldsOf(core)).toEqual(fields);
  save("p7", ...names.slice(0, 5).map((name) => set("card", name, 1)));

  expect(fieldsOf(core)).toEqual([
    ...names.slice(0, 5).map((name) => [name, 1, "p7"]),
    ...fields.slice(5),
  ]);
});

test("an edit after a refused one sees what is there, and not what the refused one had", async () => {
  const core = await newCore();

  saver(core)("ann", create("card", { a: 1 }));

  const output = ask(
    core,
    decide(
      edit("B1/x", "bob", [set("card", "a", 2), set("none", "a", 2)]),
      edit("B2/x", "bob", [set("card", "a", 3)]),
      edit("B3/x", "bob", [set("card", "a", 4), set("none", "a", 4)]),
      edit("B4/x", "cat", [set("card", "a", 5)]),
    ),
  );

  const entries = output.case === "toStore" ? readEntries(output.value.entries) : [];

  expect(entries).toEqual([
    entry("B2/x", "bob", [fieldSet("card", "a", 3, 1, "ann")]),
    entry("B4/x", "cat", [fieldSet("card", "a", 5, 3, "bob")]),
  ]);
  expect(tell(core, stored(3))).toMatchObject({
    answers: [
      "B1 refused objectMissing",
      "B2 saved at 2",
      "B3 refused objectMissing",
      "B4 saved at 3",
    ],
  });
  expect(fieldsOf(core)).toEqual([["a", 5, "cat"]]);
});

const rounds = 60;
const many = 1000;
const names = Array.from({ length: many }, (_, at) => `f${at}`);

async function cardOf(count: number) {
  const core = await bareCore();
  const save = saver(core);

  save("ann", create("card", Object.fromEntries(names.slice(0, count).map((name) => [name, 0]))));

  for (const [at, name] of names.slice(0, count).entries()) {
    save(`p${at}`, set("card", name, at));
  }

  let number = 0;
  let fastest = Infinity;

  return {
    fastest: () => fastest,
    round(lists: ReadonlyArray<Parameters<typeof edit>[2]>, ...authors: ReadonlyArray<string>) {
      const proposals = lists.map((list, at) =>
        edit(`B${(number += 1)}/x`, authors[at % authors.length] ?? "bob", list),
      );

      const input = encodeCoreInput({ kind: decide(...proposals) });

      if (!input.ok) {
        throw new Error("the input does not fit the schema");
      }

      const start = performance.now();
      const output = core.step(input.bytes);

      fastest = Math.min(fastest, performance.now() - start);

      const said = decodeCoreOutput(output);

      const saved =
        said.ok && said.value.kind.case === "toStore" ? said.value.kind.value : undefined;

      if (saved !== undefined) {
        ask(core, {
          case: "dropped",
          value: { head: saved.expectedHead + saved.entries.length, reason: 1 },
        });
      }

      return saved?.entries.length ?? 0;
    },
  };
}

type Card = Awaited<ReturnType<typeof cardOf>>;

function growthOf(slow: Card, quick: Card, below: number, least: number, play: () => void): number {
  let growth = Infinity;

  for (let round = 1; round <= 10 * least && (round <= least || growth >= below); round += 1) {
    play();
    growth = slow.fastest() / quick.fastest();
  }

  return growth;
}

test("an edit opens a card once, however often it changes it", async () => {
  const small = await cardOf(10);
  const large = await cardOf(many);
  const list = Array.from({ length: many }, (_, at) => set("card", `f${at % 10}`, at));

  const growth = growthOf(large, small, 4, rounds, () => {
    expect([small.round([list]), large.round([list])]).toEqual([1, 1]);
  });

  expect(growth < 4 ? "once" : "again and again").toBe("once");
});

test("a group opens a card once, also when it refuses all edits", async () => {
  const saved = await cardOf(many);
  const refused = await cardOf(many);
  const edits = Array.from({ length: 250 }, (_, at) => [set("card", "f1", at)]);
  const wrong = edits.map((list) => [...list, set("none", "f1", 0)]);

  const growth = growthOf(refused, saved, 5, rounds, () => {
    expect([saved.round(edits), refused.round(wrong)]).toEqual([250, 0]);
  });

  expect(growth < 5 ? "once" : "for each edit").toBe("once");
});

test("an edit looks for its author once among all who wrote a card", async () => {
  const middle = await cardOf(many);
  const last = await cardOf(many);
  const list = Array.from({ length: many }, (_, at) => set("card", "f0", at));

  const growth = growthOf(middle, last, 2, rounds, () => {
    expect([middle.round([list], `p${many / 2}`), last.round([list], `p${many - 1}`)]).toEqual([
      1, 1,
    ]);
  });

  expect(growth < 2 ? "once" : "for each change").toBe("once");
});

test("an edit does not look through the authors of the refused edits before it", async () => {
  const one = await cardOf(1);
  const each = await cardOf(1);
  const people = Array.from({ length: 250 }, (_, at) => `${"p".repeat(60)}${at + 1000}`);
  const sets = Array.from({ length: 100 }, (_, at) => create(`card-${at}`, { x: 1 }));
  const wrong = Array.from({ length: 100 }, (_, at) => set(`card-${at}`, "x", 2));
  const edits = [sets, ...people.map(() => [...wrong, set("none", "x", 0)])];

  const growth = growthOf(each, one, 3, 20, () => {
    expect([one.round(edits), each.round(edits, "ann", ...people)]).toEqual([1, 1]);
  });

  expect(growth < 3 ? "never" : "for each change").toBe("never");
});
