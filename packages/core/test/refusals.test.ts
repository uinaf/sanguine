import type { Proposal } from "@sanguine.build/proto/internal/core";
import type { Change } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import type { Core } from "../src/core.ts";
import {
  brief,
  bytesOf,
  create,
  created,
  decide,
  dropped,
  edit,
  entry,
  load,
  newCore,
  object,
  remove,
  set,
  stored,
  tell,
  view,
} from "./words.ts";

const strange = new Uint8Array([0xf8, 0x07, 0x01]);
const unknownChange: Change = { kind: { case: "unknown" }, unknown: strange };

const answersTo = (core: Core, ...proposals: ReadonlyArray<Proposal>) =>
  tell(core, decide(...proposals));

async function withCard(): Promise<Core> {
  const core = await newCore();

  tell(core, load(0, bytesOf(entry("S1/s", "ann", [created("card", { x: 64 })]))));

  return core;
}

test.for<[string, ReadonlyArray<Change>, string]>([
  ["no change", [], "noChanges"],
  ["a change of an unknown kind", [remove("card"), unknownChange], "unknownKind"],
  [
    "a value of an unknown kind",
    [
      {
        kind: {
          case: "setField",
          value: {
            objectId: "card",
            field: { name: "x", value: { kind: { case: "unknown" }, unknown: strange } },
          },
        },
      },
    ],
    "unknownKind",
  ],
  [
    "an unknown field deep inside",
    [{ kind: { case: "delete", value: { objectId: "card", unknown: strange } } }],
    "unknownKind",
  ],
  ["an unknown part before a wrong change", [remove("none"), unknownChange], "unknownKind"],
  ["an object that exists", [create("card")], "objectExists"],
  ["the same new object twice", [create("new"), create("new")], "objectExists"],
  ["a set on an object that does not exist", [set("none", "x", 1)], "objectMissing"],
  ["a delete of an object that does not exist", [remove("none")], "objectMissing"],
  ["a create after a delete", [remove("card"), create("card")], "objectDeleted"],
  ["a set after a delete", [remove("card"), set("card", "x", 1)], "objectDeleted"],
  ["a second delete", [remove("card"), remove("card")], "objectDeleted"],
  [
    "a refused change after good ones",
    [set("card", "x", 1), create("new"), remove("none")],
    "objectMissing",
  ],
  [
    "a field twice",
    [
      {
        kind: {
          case: "create",
          value: {
            objectId: "new",
            type: "card",
            fields: [1, 2].map((whole) => ({
              name: "x",
              value: { kind: { case: "whole", value: whole } },
            })),
          },
        },
      },
    ],
    "fieldTwice",
  ],
])("an edit with %s is refused and changes nothing", async ([, changes, reason]) => {
  const core = await withCard();
  const asked = edit("A1/x", "bot", changes);

  expect(brief(core, decide(asked))).toBe(`A1 refused ${reason}`);
  expect(view(core, "decided").whole).toMatchObject({
    head: 1,
    objects: [object("card", { x: [64, "ann"] })],
    deletedIds: [],
  });
  expect(brief(core, decide(asked))).toBe(`A1 refused ${reason}`);
});

test("an unknown field of the edit itself is refused, but no change comes first", async () => {
  const core = await newCore();
  const good = edit("A1/x", "ann", [create("card")]);
  const empty = edit("A2/x", "ann", []);

  expect(
    answersTo(
      core,
      { ...good, edit: { ...good.edit, unknown: strange } },
      { ...empty, edit: { ...empty.edit, unknown: strange } },
    ),
  ).toEqual({ answers: ["A1 refused unknownKind", "A2 refused noChanges"] });
});

test("only the same number and digest get the first answer again", async () => {
  const core = await newCore();

  tell(core, decide(edit("A3/x", "ann", [create("card")])));
  tell(core, stored(1));
  expect(
    answersTo(
      core,
      edit("A3/x", "bot", []),
      edit("A3/y", "ann", [create("card")], 3),
      edit("B3/x", "bot", [create("card")]),
      edit("A1/x", "ann", [create("card")]),
    ),
  ).toEqual({
    answers: [
      "A3 saved at 1",
      "A3 refused numberReused",
      "B3 refused objectExists",
      "A1 refused objectExists",
    ],
  });
});

test("a digest that differs only in its last byte is another digest", async () => {
  const core = await newCore();
  const first = edit("A1/x", "ann", [remove("none")]);
  const other = { ...first.edit, digest: first.edit.digest.with(31, 0) };

  expect(brief(core, decide(first))).toBe("A1 refused objectMissing");
  expect(brief(core, decide({ ...first, edit: other }))).toBe("A1 refused numberReused");
  expect(brief(core, decide(first))).toBe("A1 refused objectMissing");
});

const wrong = (number: number, oldest?: number) =>
  edit(`A${number}/x`, "ann", [remove("none")], oldest);

test("the floor forgets every number below it, never above the edit's own number", async () => {
  const core = await newCore();
  const numbers = [1, 2, 3, 4, 5];

  const known = () => {
    const [client] = view(core, "confirmed").whole.clients;

    return [client?.floor, client?.settled.map(({ number }) => number)];
  };

  answersTo(core, ...numbers.map((number) => wrong(number)));
  expect(known()).toEqual([1, numbers]);
  answersTo(core, wrong(5, 4));
  expect(known()).toEqual([4, [4, 5]]);
  expect(answersTo(core, wrong(5, 2), wrong(3, 2))).toEqual({
    answers: ["A5 refused objectMissing", "A3 forgotten"],
  });
  expect(known()).toEqual([4, [4, 5]]);
  answersTo(core, wrong(6, 900));
  expect(known()).toEqual([6, [6]]);
  expect(answersTo(core, wrong(5), wrong(6), wrong(7))).toEqual({
    answers: ["A5 forgotten", "A6 refused objectMissing", "A7 refused objectMissing"],
  });
});

test("a dropped group settles each number once, and forget leaves no trace", async () => {
  const core = await withCard();

  const group = decide(
    edit("A2/x", "ann", [remove("card")], 2),
    edit("A2/x", "ann", [remove("card")], 2),
    edit("A2/y", "ann", [remove("card")], 2),
    edit("A1/x", "ann", [remove("card")]),
    edit("B1/x", "bot", []),
  );

  const before = view(core, "confirmed").whole;

  tell(core, group);
  expect(view(core, "confirmed").whole).toEqual(before);
  expect(view(core, "decided").whole).toMatchObject({ head: 2, objects: [], deletedIds: ["card"] });
  expect(tell(core, dropped(1, "forget"))).toBe("fault wrongHead");
  expect(tell(core, dropped(2, "forget"))).toBe("nothing");
  expect(view(core, "decided").whole).toEqual(before);
  expect(tell(core, dropped(2, "forget"))).toBe("fault noBatch");
  tell(core, group);
  expect(tell(core, dropped(2, "tooLarge"))).toEqual({
    answers: [
      "A2 refused tooLarge",
      "A2 refused tooLarge",
      "A2 refused numberReused",
      "A1 forgotten",
      "B1 refused tooLarge",
    ],
  });
  expect(view(core, "decided").whole).toEqual(view(core, "confirmed").whole);
  expect(tell(core, group)).toEqual({
    answers: [
      "A2 refused tooLarge",
      "A2 refused tooLarge",
      "A2 refused numberReused",
      "A1 forgotten",
      "B1 refused tooLarge",
    ],
  });
});

test("an empty group opens nothing", async () => {
  const core = await newCore();

  expect(tell(core, decide())).toBe("nothing");
  expect(tell(core, stored(1))).toBe("fault noBatch");
});

test("an open group already shows its new floor in the decided copy only", async () => {
  const core = await withCard();

  const numbers = (copy: "confirmed" | "decided") =>
    view(core, copy).whole.clients.map(({ clientId, floor, settled }) => [
      clientId,
      floor,
      settled.map(({ number }) => number),
    ]);

  answersTo(core, wrong(1), wrong(2), wrong(3));
  tell(core, decide(wrong(4, 3), edit("B1/x", "bot", [remove("card")])));
  expect(numbers("confirmed")).toEqual([
    ["A", 1, [1, 2, 3]],
    ["S", 1, [1]],
  ]);
  expect(numbers("decided")).toEqual([
    ["A", 3, [3, 4]],
    ["B", 1, [1]],
    ["S", 1, [1]],
  ]);
});
