import { GrantSource, type Proposal } from "../gen/core.ts";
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
const unknownChange: Change = { seenUpTo: 0, kind: { case: "unknown" }, unknown: strange };

const answersTo = (core: Core, ...proposals: ReadonlyArray<Proposal>) =>
  tell(core, decide(...proposals));

const createWith = (...names: ReadonlyArray<string>): Change => ({
  seenUpTo: 0,
  kind: {
    case: "create",
    value: {
      objectId: "new",
      type: "card",
      ...{ place: { parentId: "", order: Uint8Array.of(0x80) }, point: { x: 0, y: 0 } },
      fields: names.map((name, at) => ({
        name,
        value: { kind: { case: "whole", value: at } },
      })),
    },
  },
});

async function withCard(): Promise<Core> {
  const core = await newCore();

  tell(core, load(0, bytesOf(entry("S1/s", "ann", [created("card", { x: 64 })]))));

  return core;
}

test.for<[string, ReadonlyArray<Change>, string]>([
  ["no change", [], "noChanges"],
  ["two creates with one id", [create("new"), create("new")], "objectExists"],
  ["a change of an unknown kind", [remove("card"), unknownChange], "unknownKind"],
  [
    "a value of an unknown kind",
    [
      {
        seenUpTo: 0,
        kind: {
          case: "setField",
          value: {
            objectId: "card",
            field: {
              name: "x",
              value: { kind: { case: "unknown" }, unknown: strange },
            },
          },
        },
      },
    ],
    "unknownKind",
  ],
  [
    "an unknown field deep inside",
    [
      {
        seenUpTo: 0,
        kind: {
          case: "delete",
          value: { objectId: "card", from: { parentId: "" }, unknown: strange },
        },
      },
    ],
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
  ["a field twice", [createWith("x", "x")], "fieldTwice"],
  ["a later field twice", [createWith("x", "y", "y")], "fieldTwice"],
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

test("an unknown field of the edit itself is refused, also without a change", async () => {
  const core = await newCore();
  const good = edit("A1/x", "ann", [create("card")]);
  const empty = edit("A2/x", "ann", []);

  expect(
    answersTo(
      core,
      { ...good, edit: { ...good.edit, unknown: strange } },
      { ...empty, edit: { ...empty.edit, unknown: strange } },
    ),
  ).toEqual({ answers: ["A1 refused unknownKind", "A2 refused unknownKind"] });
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

test("a smaller pass keeps the first answer and refuses only new edits", async () => {
  const core = await newCore();

  const can = {
    canView: true,
    canSuggest: true,
    canEdit: false,
    canComment: false,
    canAdmin: false,
    canExport: false,
    canApprove: false,
  };

  const saved = edit("A1/x", "ann", [create("card")]);
  const next = edit("A2/x", "ann", [remove("card")]);

  tell(core, decide(saved));
  tell(core, stored(1));

  const group = {
    proposals: [saved, edit("A1/y", "ann", []), next, next],
    heldIds: [],
    savedAt: 1000,
  };

  const signed = { can, source: GrantSource.signed, passPosition: 0 };
  const trusted = { source: GrantSource.trusted, passPosition: 0 };
  expect(brief(core, { case: "decide", value: { ...group, access: { grants: [signed] } } })).toBe(
    "fault unreadable",
  );
  expect(
    tell(core, {
      case: "decide",
      value: { ...group, access: { grants: [signed, signed, { ...trusted, can }, trusted] } },
    }),
  ).toEqual({
    answers: [
      "A1 saved at 1",
      "A1 refused numberReused",
      "A2 refused notAllowed",
      "A2 refused notAllowed",
    ],
  });
  expect(brief(core, decide(next))).toBe("A2 refused notAllowed");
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

  const known = () => {
    const [client] = view(core, "confirmed").whole.clients;

    return [client?.floor, client?.settled.map(({ number }) => number)];
  };

  const save = (number: number, oldest: number, position: number) => {
    tell(core, decide(edit(`A${number}/x`, "ann", [create(`card ${number}`)], oldest)));
    tell(core, stored(position));
  };

  answersTo(core, wrong(1), wrong(2), wrong(3, 3), wrong(4, 4), wrong(1, 4));
  expect(known(), "a refusal and a repeated edit move nothing").toEqual([1, [1, 2, 3, 4]]);
  save(5, 4, 1);
  expect(known()).toEqual([4, [4, 5]]);
  expect(answersTo(core, wrong(4), wrong(3))).toEqual({
    answers: ["A4 refused objectMissing", "A3 forgotten"],
  });
  save(6, 900, 2);
  expect(known(), "not above its own number").toEqual([6, [6]]);
  save(8, 2, 3);
  expect(known(), "it never sinks").toEqual([6, [6, 8]]);
  expect(answersTo(core, wrong(5), wrong(7))).toEqual({
    answers: ["A5 forgotten", "A7 refused objectMissing"],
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
      "A1 refused tooLarge",
      "B1 refused tooLarge",
    ],
  });
  expect(view(core, "decided").whole).toEqual(view(core, "confirmed").whole);
  expect(tell(core, group)).toEqual({
    answers: [
      "A2 refused tooLarge",
      "A2 refused tooLarge",
      "A2 refused numberReused",
      "A1 refused tooLarge",
      "B1 refused tooLarge",
    ],
  });
});

test("a dropped group also answers an edit that was saved before", async () => {
  const core = await newCore();
  const saved = edit("A1/x", "ann", [create("card")]);

  tell(core, decide(saved));
  tell(core, stored(1));
  tell(core, decide(saved, edit("A2/x", "ann", [remove("card")])));
  expect(tell(core, dropped(2, "tooLarge"))).toEqual({
    answers: ["A1 saved at 1", "A2 refused tooLarge"],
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
  tell(
    core,
    decide(edit("A4/x", "ann", [create("new")], 3), edit("B1/x", "bot", [remove("card")])),
  );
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

const make = (number: number, digest = "x") =>
  edit(`A${number}/${digest}`, "ann", [create(`card${number}`)]);

test("numbers in any order are listed from low to high, each with its own first answer", async () => {
  const core = await newCore();

  const known = (copy: "confirmed" | "decided") =>
    view(core, copy).whole.clients.flatMap(({ settled }) =>
      settled.map(({ number, outcome }) =>
        outcome.case === "saved" ? `${number} at ${outcome.value.position}` : `${number} refused`,
      ),
    );

  const first = decide(make(9), wrong(5), make(6), make(2));
  const second = decide(make(4), wrong(7), make(1), make(12));

  const firstAnswers = [
    "A9 saved at 1",
    "A5 refused objectMissing",
    "A6 saved at 2",
    "A2 saved at 3",
  ];

  const secondAnswers = [
    "A4 saved at 4",
    "A7 refused objectMissing",
    "A1 saved at 5",
    "A12 saved at 6",
  ];

  tell(core, first);
  tell(core, stored(3));
  expect(tell(core, first)).toEqual({ answers: firstAnswers });
  tell(core, second);

  const before = ["2 at 3", "5 refused", "6 at 2", "9 at 1"];

  const after = [
    ...["1 at 5", "2 at 3", "4 at 4", "5 refused"],
    ...["6 at 2", "7 refused", "9 at 1", "12 at 6"],
  ];

  expect([known("confirmed"), known("decided")]).toEqual([before, after]);
  tell(core, stored(6));
  expect(tell(core, first)).toEqual({ answers: firstAnswers });
  expect(tell(core, second)).toEqual({ answers: secondAnswers });
  expect(brief(core, decide(make(4, "y")))).toBe("A4 refused numberReused");
  expect(known("confirmed")).toEqual(after);
  tell(core, decide(wrong(8), edit("A14/x", "ann", [create("card14")], 6)));
  tell(core, stored(7));
  expect(known("confirmed")).toEqual([
    ...["6 at 2", "7 refused", "8 refused", "9 at 1", "12 at 6", "14 at 7"],
  ]);
});
