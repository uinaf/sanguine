import { expect, test } from "vite-plus/test";
import { ask, type CoreOutputKind } from "../src/core.ts";
import {
  asks,
  bytesOf,
  create,
  createAt,
  created,
  decide,
  decideWhile,
  dropped,
  edit,
  entry,
  load,
  move,
  newCore,
  set,
  started,
  startRun,
  stored,
} from "./words.ts";

function names(output: CoreOutputKind) {
  if (output.case !== "released") {
    throw Error(output.case);
  }

  return output.value.held.map(({ answer, indexes }) => [
    answer,
    ...Array.from({ length: indexes.length / 2 }, (_, i) =>
      new DataView(indexes.buffer, indexes.byteOffset, indexes.length).getUint16(2 * i),
    ),
  ]);
}

const touch = (number: number, id: string) => edit(`B${number}/b`, "bot 2/ann", [set(id, "v", 1)]);

test("only fresh refusals have indexes, even after storage and a change of parent", async () => {
  const core = await newCore();

  const setup = edit("A1/a", "ann", [
    create("p"),
    create("q"),
    createAt("x", { in: "p" }),
    createAt("y", { in: "q" }),
  ]);

  expect(ask(core, decide(setup, asks("B1/b", "bot for ann", startRun()))).case).toBe("toStore");
  expect(names(ask(core, stored(2)))).toEqual([]);
  const first = edit("B2/b", "bot 2/ann", [set("p", "v", 2)]);
  const second = edit("B3/c", "bot 2/ann", [set("q", "v", 3), set("y", "v", 4)]);

  const group = decideWhile(
    ["missing", "x", "y"],
    first,
    first,
    edit("A2/a", "ann", [move("x", { in: "q" }, "p")]),
    second,
  );

  expect(ask(core, group).case).toBe("toStore");
  expect(names(ask(core, stored(3)))).toEqual([
    [1, 2],
    [4, 2, 3],
  ]);
  expect(names(ask(core, decideWhile(["x", "y"], first, second)))).toEqual([]);
  const third = edit("B4/d", "bot 2/ann", [set("x", "v", 3)]);
  expect(ask(core, decideWhile(["x"], third, edit("A3/a", "ann", [create("z")]))).case).toBe(
    "toStore",
  );
  expect(ask(core, dropped(4, "forget")).case).toBe("done");
  expect(names(ask(core, decideWhile(["q"], third)))).toEqual([[1, 1]]);
});

test("a split recomputes the remaining indexes against the new holds", async () => {
  const core = await newCore();
  const ids = Array.from({ length: 33 }, (_, i) => `c${i}`);

  for (const [i, id] of ids.entries()) {
    const text = "t".repeat(65_000);
    expect(
      ask(
        core,
        load(
          i,
          bytesOf(
            entry(`S${i + 1}/s`, "ann", [created(id, { a: text, b: text, c: text, d: text })]),
          ),
        ),
      ).case,
    ).toBe("done");
  }

  expect(ask(core, load(33, bytesOf(started("B1/b", "bot 34/ann")))).case).toBe("done");
  const proposals = ids.map((id, i) => edit(`B${i + 2}/b`, "bot 34/ann", [set(id, "v", 1)]));
  const held = ids.toSorted();
  expect(names(ask(core, decideWhile(held, ...proposals)))).toEqual(
    ids.slice(0, 32).map((id, i) => [i + 1, held.indexOf(id) + 1]),
  );
  expect(names(ask(core, decideWhile(["c32"], ...proposals.slice(32))))).toEqual([[1, 1]]);
});

test("a move carries the first eight and uncovers the ninth", async () => {
  const core = await newCore();
  const ids = Array.from({ length: 70 }, (_, i) => `h${String(i).padStart(2, "0")}`);

  const cards = [
    create("left"),
    create("right"),
    createAt("inner", { in: "left" }),
    ...ids.map((id) => createAt(id, { in: "inner" })),
    createAt("z", { in: "left" }),
  ];

  expect(
    ask(core, decide(edit("A1/a", "ann", cards), asks("B1/b", "bot for ann", startRun()))).case,
  ).toBe("toStore");
  ask(core, stored(2));
  expect(
    ask(
      core,
      decideWhile(
        [...ids, "z"],
        touch(2, "left"),
        edit("A2/a", "ann", [move("h00", { in: "right" }, "inner")]),
        touch(3, "left"),
        edit("A3/a", "ann", [move("inner", { in: "right" }, "left")]),
        touch(4, "left"),
        touch(5, "right"),
      ),
    ).case,
  ).toBe("toStore");
  expect(names(ask(core, stored(4)))).toEqual([
    [1, 1, 2, 3, 4, 5, 6, 7, 8],
    [3, 2, 3, 4, 5, 6, 7, 8, 9],
    [5, 71],
    [6, 1, 2, 3, 4, 5, 6, 7, 8],
  ]);
});

test("all 256 refusals can name the last of 10,000 holds", async () => {
  const core = await newCore();
  const ids = Array.from({ length: 9999 }, (_, i) => `h${String(i).padStart(4, "0")}`);
  const setup = edit("A1/a", "ann", [create("z")]);

  expect(ask(core, decide(setup, asks("B1/b", "bot for ann", startRun()))).case).toBe("toStore");
  expect(names(ask(core, stored(2)))).toEqual([]);

  const proposals = Array.from({ length: 256 }, (_, i) => touch(i + 2, "z"));

  expect(names(ask(core, decideWhile([...ids, "z"], ...proposals)))).toEqual(
    proposals.map((_, i) => [i + 1, 10_000]),
  );
});
