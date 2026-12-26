import type { Changes } from "../gen/core.ts";
import { maxSize } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { ask, type Core } from "../src/core.ts";
import {
  brief,
  bytesOf,
  changes,
  create,
  created,
  decide,
  deleted,
  dropped,
  edit,
  entry,
  fieldSet,
  load,
  newCore,
  object,
  plainFields,
  preview,
  read,
  remove,
  set,
  stored,
  tell,
  withNames,
} from "./words.ts";

function pagesAfter(core: Core, after: number): Array<Changes> {
  const pages: Array<Changes> = [];

  for (;;) {
    const output = ask(core, changes(after, pages.length));

    if (output.case !== "changes") {
      throw new Error(`the core gave ${output.case} and not page ${pages.length}`);
    }

    pages.push(output.value);

    if (!output.value.more) {
      return pages;
    }
  }
}

const changedAfter = (core: Core, after: number) => {
  const pages = pagesAfter(core, after);

  return {
    number: pages[0]?.number,
    whole: pages[0]?.whole,
    objects: Object.fromEntries(pages.flatMap((page) => withNames(page).map(plainFields))),
    removed: pages.flatMap(({ removedIds }) => removedIds),
  };
};

const part = (number: number, objects = {}, removed: ReadonlyArray<string> = []) => ({
  number,
  whole: false,
  objects,
  removed,
});

const whole = (number: number, objects = {}) => ({ number, whole: true, objects, removed: [] });

const log = [
  entry("B8/x", "bot", [created("card", { x: 1 })]),
  entry("B9/x", "bot", [created("note")]),
  entry("A1/x", "ann", [fieldSet("card", "x", 5, 1, "bot")]),
  entry("B1/y", "bot", [deleted(object("note", {}, "card", "bot"))]),
].map(bytesOf);

test("reading only what changed, as in the specification", async () => {
  const core = await newCore();
  const first = edit("A1/x", "ann", [set("card", "x", 5)]);
  const second = edit("A2/y", "ann", [create("pin")]);
  const third = edit("A3/z", "ann", [set("note", "x", 1), set("gone", "x", 1)]);

  tell(core, load(0, ...log.slice(0, 2)));
  expect(changedAfter(core, 0)).toEqual(whole(1, { card: { x: 1 }, note: {} }));
  expect(changedAfter(core, 1)).toEqual(part(2));
  expect(tell(core, preview(first, second, third))).toBe("nothing");
  expect(changedAfter(core, 2)).toEqual(part(3, { card: { x: 5 }, pin: {} }));
  expect(tell(core, load(2, ...log.slice(2)))).toBe("nothing");
  expect(brief(core, preview(first, second))).toBe("A1 saved at 3");
  expect(changedAfter(core, 3)).toEqual(part(4, { card: { x: 5 }, pin: {} }, ["note"]));
  expect(tell(core, load(0))).toBe("fault wrongPosition");
  expect(changedAfter(core, 4)).toEqual(part(5));
  expect(changedAfter(core, 4)).toEqual(whole(5, { card: { x: 5 }, pin: {} }));
  expect(tell(core, preview())).toBe("nothing");
  expect(changedAfter(core, 5)).toEqual(part(6, {}, ["pin"]));

  const other = await newCore();

  tell(other, load(0, ...log));
  expect(changedAfter(other, 6)).toEqual(whole(7, { card: { x: 5 } }));
});

test("the number goes from the largest one to 1, and 0 always asks for everything", async () => {
  const core = await newCore();

  tell(core, load(0, ...log));
  expect(changedAfter(core, Number.MAX_SAFE_INTEGER)).toEqual(whole(1, { card: { x: 5 } }));
  expect(changedAfter(core, 1)).toEqual(part(2));
  expect(changedAfter(core, 0)).toEqual(whole(1, { card: { x: 5 } }));
  expect(changedAfter(core, 1)).toEqual(part(2));
});

test("a group is listed when it is stored, and the preview that it ends at once", async () => {
  const core = await newCore();
  const group = decide(edit("B1/x", "bot", [create("card"), create("gone"), remove("gone")]));

  changedAfter(core, 0);
  tell(core, preview(edit("A1/x", "ann", [create("pin")])));
  expect(changedAfter(core, 1)).toEqual(part(2, { pin: {} }));
  tell(core, group);
  expect(tell(core, preview())).toBe("fault batchOpen");
  expect(changedAfter(core, 2)).toEqual(part(3, {}, ["pin"]));
  tell(core, dropped(1, "forget"));
  expect(changedAfter(core, 3)).toEqual(part(4));
  tell(core, group);
  tell(core, stored(1));
  expect(changedAfter(core, 4)).toEqual(part(5, { card: {} }, ["gone"]));
});

test("a preview is listed again when it ends, also when the core had no number before", async () => {
  const core = await newCore();

  tell(core, preview(edit("A1/x", "ann", [create("pin")])));
  expect(changedAfter(core, 0)).toEqual(whole(1, { pin: {} }));
  tell(core, decide(edit("B1/x", "bot", [])));
  expect(changedAfter(core, 1)).toEqual(part(2, {}, ["pin"]));
  tell(core, preview(edit("A1/x", "ann", [create("dot")])));
  expect(changedAfter(core, 2)).toEqual(part(3, { dot: {} }));
  tell(core, load(0));
  expect(changedAfter(core, 3)).toEqual(part(4, {}, ["dot"]));
});

test("a preview says what the confirmed copy already knows, for each edit alone", async () => {
  const core = await newCore();
  const saved = edit("A5/x", "ann", [create("card")], 4);

  tell(core, decide(saved, edit("A6/x", "ann", [remove("none")], 4)));
  tell(core, stored(1));

  const asked = preview(
    edit("A3/x", "ann", [create("old")]),
    saved,
    edit("A5/y", "ann", [create("card")], 5),
    edit("A6/x", "ann", [], 9),
    edit("A7/x", "ann", [create("new")], 7),
    saved,
    edit("A7/x", "ann", [create("new")]),
  );

  const known =
    "A3 forgotten, A5 saved at 1, A5 refused numberReused, A6 refused objectMissing, A5 saved at 1";

  expect(brief(core, asked)).toBe(known);
  expect(brief(core, asked)).toBe(known);
});

test("a reading goes on only with its own next page", async () => {
  const core = await newCore();
  const long = "a".repeat(65_536);
  const interrupted = "fault readInterrupted";
  const fields = { a: long, b: long, c: long, d: "a".repeat(maxSize.canvasObject - 200_000) };
  const ids = Array.from({ length: 20 }, (_, index) => `o${String(index).padStart(2, "0")}`);

  const start = (after: number) => {
    expect(ask(core, changes(after))).toMatchObject({ value: { number: after + 1, more: true } });
  };

  for (const [index, id] of ids.entries()) {
    tell(core, decide(edit(`A${index + 1}/x`, "ann", [create(id, fields)])));
    tell(core, stored(index + 1));
  }

  start(0);
  expect(brief(core, changes(0, 2))).toBe(interrupted);
  expect(brief(core, changes(0, 1))).toBe(interrupted);
  start(0);
  expect(brief(core, changes(1, 1))).toBe(interrupted);
  start(0);
  expect(brief(core, read("shown", 1))).toBe(interrupted);
  start(0);
  expect(brief(core, stored(1))).toBe("fault noBatch");
  expect(brief(core, changes(0, 1))).toBe(interrupted);

  const pages = pagesAfter(core, 0);

  expect(pages.map(({ number, whole: isWhole }) => [number, isWhole])).toEqual(
    pages.map(() => [1, true]),
  );
  expect(pages.flatMap(({ objects }) => objects.map(({ id }) => id))).toEqual(ids);

  tell(
    core,
    decide(
      edit(
        "B1/x",
        "bot",
        ids.slice(1).map((id) => set(id, "e", 1)),
      ),
    ),
  );
  tell(core, stored(21));
  start(1);
  expect(brief(core, read("shown", 1))).toBe(interrupted);
  expect(changedAfter(core, 1)).toMatchObject({ number: 2, whole: false, removed: [] });
  expect(changedAfter(core, 2)).toEqual(part(3));
});

test("65,536 listed ids are a part, and 1 more makes the next answer whole", async () => {
  const most = 65_536;
  const ids = Array.from({ length: most + 1 }, (_, index) => `x${String(index).padStart(5, "0")}`);

  const drop = (from: number, to: number) =>
    decide(
      ...Array.from({ length: Math.ceil((to - from) / 1000) }, (_, at) =>
        edit(
          `A${from + at + 1}/x`,
          "ann",
          ids
            .slice(from + at * 1000, Math.min(from + (at + 1) * 1000, to))
            .flatMap((id) => [create(id), remove(id)]),
        ),
      ),
    );

  const answers = [];

  for (const count of [most, most + 1]) {
    const core = await newCore();
    let head = 0;

    changedAfter(core, 0);

    for (const [from, to] of [
      [0, 40_000],
      [40_000, count],
    ] as const) {
      const said = ask(core, drop(from, to));

      head += said.case === "toStore" ? said.value.entries.length : 0;
      ask(core, stored(head));
    }

    const { number, whole: isWhole, removed } = changedAfter(core, 1);

    answers.push([number, isWhole, removed.length, removed.at(-1)]);
  }

  expect(answers).toEqual([
    [2, false, most, "x65535"],
    [2, true, 0, undefined],
  ]);
});

const fortyThousand = (first: string) =>
  preview(
    ...Array.from({ length: 40 }, (_, group) =>
      edit(
        `A${group + 1}/x`,
        "ann",
        Array.from({ length: 1000 }, (_unused, at) => create(`${first}${group * 1000 + at}`)),
      ),
    ),
  );

test("two previews that together list more than 65,536 ids make the next answer whole", async () => {
  const core = await newCore();

  changedAfter(core, 0);
  tell(core, fortyThousand("old"));
  tell(core, fortyThousand("new"));

  const { whole: isWhole, removed, ...rest } = changedAfter(core, 1);

  expect([isWhole, removed]).toEqual([true, []]);
  expect(Object.keys(rest.objects)).toHaveLength(40_000);
});

const longIds = (first: string, count: number) =>
  Array.from({ length: count }, (_, index) => first + String(index).padStart(63, "0"));

test("removed ids that find no room behind large objects come on the next page", async () => {
  const core = await newCore();
  const objects = longIds("o", 60);
  const removed = longIds("x", 40_000);
  let head = 0;

  const save = (list: Parameters<typeof edit>[2]) => {
    head += 1;
    ask(core, decide(edit(`A${head}/x`, "ann", list)));
    ask(core, stored(head));
  };

  changedAfter(core, 0);

  for (const id of objects) {
    save([create(id, { text: "a".repeat(60_000) })]);
  }

  for (let from = 0; from < removed.length; from += 500) {
    save(removed.slice(from, from + 500).flatMap((id) => [create(id), remove(id)]));
  }

  const pages = pagesAfter(core, 1);

  expect(pages.map(({ whole: isWhole }) => isWhole)).toEqual([false, false]);
  expect(pages.map((page) => page.objects.length)).toEqual([60, 0]);
  expect(pages.flatMap((page) => page.objects.map(({ id }) => id))).toEqual(objects);
  expect(pages.flatMap(({ removedIds }) => removedIds)).toEqual(removed);
  expect(pages[0]?.removedIds.length, "the first page has some of them").toBeGreaterThan(0);
}, 60_000);
