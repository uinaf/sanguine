import { expect, test } from "vite-plus/test";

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

test("a refusal that depended on an entry that was dropped as unavailable", async () => {
  const core = await withDroppedDelete();

  expect(tell(core, dropped(2, "unavailable"))).toEqual({
    answers: ["A5 refused unavailable", "B7 refused unavailable"],
  });
  expect(view(core, "confirmed").whole).toMatchObject({ head: 1, objects: [card], deletedIds: [] });
  expect(tell(core, decide(edit("A5/x", "ann", [remove("card")])))).toEqual({
    answers: ["A5 refused unavailable"],
  });
  expect(tell(core, decide(edit("B7/y", "bot", [set("card", "x", 1)])))).toEqual({
    answers: ["B7 refused unavailable"],
  });
});

test("a late copy", async () => {
  const core = await newCore();
  const first = edit("A1/x", "ann", [create("card")]);

  const entries = [
    entry("A1/x", "ann", [created("card")]),
    entry("A2/y", "ann", [fieldSet("card", "x", 1, null)]),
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
  expect(tell(later, decide(first))).toEqual({ answers: ["A1 saved at 1"] });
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
