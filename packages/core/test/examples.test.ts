import { expect, test } from "vite-plus/test";

import { ask, type Core, type Proposal, savedEditIn } from "../src/core.ts";
import {
  brief,
  bytesOf,
  create,
  created,
  decide,
  deleted,
  digestOf,
  dropped,
  edit,
  entry,
  fieldSet,
  load,
  newCore,
  object,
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

test("a group with a refusal and a repeat", async () => {
  const core = await newCore();

  const entries = [
    entry("A1/x", "ann", [created("card", { x: 64 })]),
    entry("B1/y", "bot", [fieldSet("card", "x", 128, 64, "ann"), fieldSet("card", "z", 1, null)]),
  ];

  expect(
    tell(
      core,
      decide(
        edit("A1/x", "ann", [create("card", { x: 64 })]),
        edit("B1/y", "bot", [set("card", "x", 128), set("card", "z", 1)]),
        edit("A2/z", "ann", [create("card")]),
        edit("A1/x", "ann", [create("card", { x: 64 })]),
      ),
    ),
  ).toEqual({ after: 0, toStore: entries });
  expect(tell(core, decide())).toBe("fault batchOpen");
  expect(brief(core, stored(1))).toBe("fault wrongHead");
  expect(tell(core, stored(2))).toEqual({
    answers: ["A1 saved at 1", "B1 saved at 2", "A2 refused objectExists", "A1 saved at 1"],
    after: 0,
    toSend: entries,
  });
  expect(
    tell(
      core,
      decide(edit("A2/z", "ann", [create("card")]), edit("A2/q", "ann", [create("card")])),
    ),
  ).toEqual({ answers: ["A2 refused objectExists", "A2 refused numberReused"] });
  expect(tell(core, stored(2))).toBe("fault noBatch");
});

test("a second group starts after the entries of the first", async () => {
  const core = await newCore();

  tell(core, decide(edit("A1/x", "ann", [create("card")])));
  tell(core, stored(1));
  expect(tell(core, decide(edit("A2/x", "ann", [create("note")])))).toMatchObject({ after: 1 });
  expect(tell(core, stored(2))).toEqual({
    answers: ["A2 saved at 2"],
    after: 1,
    toSend: [entry("A2/x", "ann", [created("note")])],
  });
});

const withDroppedDelete = async () => {
  const core = await newCore();

  tell(core, load(0, bytesOf(entry("C1/c", "ann", [created("card", { x: 64 })]))));
  expect(
    tell(
      core,
      decide(edit("A5/x", "ann", [remove("card")]), edit("B7/y", "bot", [set("card", "x", 1)])),
    ),
  ).toEqual({
    after: 1,
    toStore: [entry("A5/x", "ann", [deleted(object("card", { x: [64, "ann"] }))])],
  });

  return core;
};

const card = object("card", { x: [64, "ann"] });

test("a refusal that depended on an entry that was dropped and forgotten", async () => {
  const core = await withDroppedDelete();

  expect(tell(core, dropped(2, "forget"))).toBe("nothing");
  expect(view(core, "decided").whole).toEqual(view(core, "confirmed").whole);
  expect(view(core, "confirmed").whole).toMatchObject({ head: 1, objects: [card], deletedIds: [] });
  expect(view(core, "confirmed").whole.clients.map(({ clientId }) => clientId)).toEqual(["C"]);
});

test("a refusal that depended on an entry that was dropped as too large", async () => {
  const core = await withDroppedDelete();

  expect(tell(core, dropped(2, "tooLarge"))).toEqual({
    answers: ["A5 refused tooLarge", "B7 refused tooLarge"],
  });
  expect(view(core, "confirmed").whole).toMatchObject({ head: 1, objects: [card], deletedIds: [] });
  expect(tell(core, decide(edit("A5/x", "ann", [remove("card")])))).toEqual({
    answers: ["A5 refused tooLarge"],
  });
  expect(tell(core, decide(edit("B7/y", "bot", [set("card", "x", 1)])))).toEqual({
    answers: ["B7 refused tooLarge"],
  });
});

test("a late copy", async () => {
  const core = await newCore();
  const first = edit("A1/x", "ann", [create("card")]);

  const entries = [
    entry("A1/x", "ann", [created("card")]),
    withEdit(entry("A2/y", "ann", [fieldSet("card", "x", 1, null)]), { oldestOpenEdit: 2 }),
  ];

  tell(core, decide(first));
  expect(tell(core, stored(1))).toMatchObject({ answers: ["A1 saved at 1"] });
  tell(core, decide(edit("A2/y", "ann", [set("card", "x", 1)], 2)));
  expect(tell(core, stored(2))).toMatchObject({ answers: ["A2 saved at 2"] });
  expect(view(core, "confirmed").whole.clients).toEqual([
    {
      clientId: "A",
      floor: 2,
      settled: [
        { number: 2, digest: digestOf("y"), outcome: { case: "saved", value: { position: 2 } } },
      ],
    },
  ]);
  expect(tell(core, decide(first))).toEqual({ answers: ["A1 forgotten"] });

  const later = await newCore();

  tell(later, load(0, ...entries.map(bytesOf)));
  expect(tell(later, decide(first))).toEqual({ answers: ["A1 forgotten"] });
});

const floorOf = (core: Core) => view(core, "confirmed").whole.clients[0]?.floor;

test("what moves a floor", async () => {
  const core = await newCore();
  const log: Array<Uint8Array> = [];

  const save = (asked: Proposal, position: number): string => {
    ask(core, decide(asked));

    const sent = ask(core, stored(position));
    const [bytes] = sent.case === "released" ? (sent.value.toSend?.entries ?? []) : [];

    if (sent.case !== "released" || bytes === undefined) {
      throw new Error("the core saved nothing");
    }

    log.push(bytes);

    const outcome = sent.value.answers[0]?.outcome;
    const at = outcome?.case === "saved" ? outcome.value.position : outcome?.case;

    return `saved at ${at}, entry ${savedEditIn(bytes)?.oldestOpenEdit}, floor ${floorOf(core)}`;
  };

  const first = edit("A1/a", "ann", [create("card")]);
  const second = edit("A2/b", "ann", [set("none", "x", 1)], 2);
  const third = edit("A5/c", "ann", [set("card", "x", 1)], 9);

  expect(save(first, 1)).toBe("saved at 1, entry 1, floor 1");
  expect(tell(core, decide(second))).toEqual({ answers: ["A2 refused objectMissing"] });
  expect(floorOf(core), "after a refusal").toBe(1);
  expect(tell(core, decide({ ...first, oldestOpenEdit: 2 }))).toEqual({
    answers: ["A1 saved at 1"],
  });
  expect(floorOf(core), "after a repeated edit").toBe(1);
  tell(core, decide(third));
  expect(tell(core, dropped(2, "forget"))).toBe("nothing");
  expect(floorOf(core), "after a dropped group").toBe(1);
  expect(save(third, 2)).toBe("saved at 2, entry 5, floor 5");
  expect(tell(core, decide(second))).toEqual({ answers: ["A2 forgotten"] });
  expect(save(edit("A7/d", "ann", [set("card", "x", 2)], 3), 3)).toBe(
    "saved at 3, entry 5, floor 5",
  );

  const later = await newCore();

  tell(later, load(0, ...log));
  expect(tell(later, decide(second, third))).toEqual({
    answers: ["A2 forgotten", "A5 saved at 2"],
  });
  expect(floorOf(later)).toBe(5);

  const next = entry("A8/e", "ann", [fieldSet("card", "x", 3, 2, "ann")]);

  for (const oldestOpenEdit of [4, 9]) {
    expect(tell(later, load(3, bytesOf(withEdit(next, { oldestOpenEdit }))))).toBe(
      "fault badEntry",
    );
  }

  expect(floorOf(later)).toBe(5);
});

test("a guess that turns out wrong", async () => {
  const core = await newCore();
  const guess = preview(edit("A1/x", "ann", [set("card", "x", 64)]));

  expect(tell(core, guess)).toBe("nothing");
  expect(shown(core)).toEqual({});
  expect(view(core, "confirmed").whole.clients).toEqual([]);
  expect(tell(core, load(0, bytesOf(entry("B1/y", "bot", [created("card")]))))).toBe("nothing");
  expect(shown(core)).toEqual({ card: {} });
  expect(tell(core, guess)).toBe("nothing");
  expect(shown(core)).toEqual({ card: { x: 64 } });
  expect(
    tell(
      core,
      load(
        1,
        bytesOf(entry("A1/x", "ann", [fieldSet("card", "x", 64, null)])),
        bytesOf(entry("B2/z", "bot", [fieldSet("card", "x", 9, 64, "ann")])),
      ),
    ),
  ).toBe("nothing");
  expect(shown(core)).toEqual({ card: { x: 9 } });
});

test("a decided guess is settled", async () => {
  const core = await newCore();
  const guess = edit("A1/x", "ann", [set("card", "x", 64)]);

  expect(tell(core, decide(guess))).toEqual({ answers: ["A1 refused objectMissing"] });
  tell(core, load(0, bytesOf(entry("B1/y", "bot", [created("card")]))));
  expect(tell(core, decide(guess))).toEqual({ answers: ["A1 refused objectMissing"] });
});

test("reading and faults", async () => {
  const core = await newCore();
  const cut = bytesOf(entry("B2/z", "bot", [created("other")])).slice(0, -1);
  const guess = { card: { x: 5 } };

  tell(core, load(0, bytesOf(entry("A1/x", "ann", [created("card")]))));
  expect(tell(core, preview(edit("A2/x", "ann", [set("card", "x", 5)])))).toBe("nothing");
  expect(shown(core)).toEqual(guess);
  expect(shown(core)).toEqual(guess);
  expect(brief(core, { case: "read", value: { copy: 9, page: 0 } })).toBe("fault unreadable");
  expect(brief(core, { case: "unknown" })).toBe("fault unreadable");
  expect(brief(core, { case: "dropped", value: { head: 1, reason: 9 } })).toBe("fault unreadable");
  expect(tell(core, load(0))).toBe("fault wrongPosition");
  expect(tell(core, load(0, cut))).toBe("fault wrongPosition");
  expect(tell(core, load(1, cut))).toBe("fault badEntry");
  expect(tell(core, load(1, bytesOf(entry("B2/z", "bot", [created("other")], 1))))).toBe(
    "fault badEntry",
  );
  expect(tell(core, read("shown", 1))).toBe("fault readInterrupted");
  expect(shown(core)).toEqual(guess);
});
