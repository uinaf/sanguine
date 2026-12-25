import type { Change, Entry } from "@sanguine.build/proto/v1";
import { is, string } from "valibot";
import { expect, test } from "vite-plus/test";

import type { Proposal } from "../gen/core.ts";
import {
  asks,
  brief,
  bytesOf,
  create,
  created,
  decide,
  dropped,
  edit,
  ended,
  endRun,
  entry,
  load,
  newCore,
  type Plain,
  plainFields,
  preview,
  remove,
  seenUpTo,
  set,
  shown,
  started,
  stored,
  tell,
  undoRun,
  view,
} from "./words.ts";

async function newLog(...entries: ReadonlyArray<Entry>) {
  const log = entries.map(bytesOf);

  const open = async () => {
    const core = await newCore();

    expect(tell(core, load(0, ...log))).toBe("nothing");

    return core;
  };

  const core = await open();

  const says = (asked: Proposal): string => {
    const said = tell(core, decide(asked));

    if (is(string(), said) || !("toStore" in said)) {
      return !is(string(), said) && "answers" in said ? said.answers.join() : "no answer";
    }

    log.push(...said.toStore.map(bytesOf));

    return brief(core, stored(log.length));
  };

  return { core, log, open, says };
}

const cardIn = (core: Awaited<ReturnType<typeof newCore>>): Record<string, Plain> =>
  Object.fromEntries(view(core, "confirmed").whole.objects.map(plainFields))["card"] ?? {};

const week = (to: number) => set("card", "week", to);

test("what an agent has not seen, as in the specification", async () => {
  const start = [
    entry("S1/s", "ann", [created("card", { title: "A", week: 10 })]),
    started("B1/a", "bot 2/ann"),
    started("C1/a", "cat 3/ben"),
  ];

  const steps: ReadonlyArray<[asked: Proposal, answer: string]> = [
    [edit("S2/b", "ann", [week(20)]), "S2 saved at 4"],
    [seenUpTo(3, edit("B2/b", "bot 2/ann", [week(11)])), "B2 refused changed"],
    [seenUpTo(3, edit("B3/c", "bot 2/ann", [set("card", "title", "B")])), "B3 saved at 5"],
    [seenUpTo(3, edit("B4/d", "bot 2/ann", [remove("card")])), "B4 refused changed"],
    [seenUpTo(5, edit("B5/e", "bot 2/ann", [week(21)])), "B5 saved at 6"],
    [seenUpTo(5, edit("B6/f", "bot 2/ann", [week(22)])), "B6 saved at 7"],
    [seenUpTo(5, edit("C2/b", "cat 3/ben", [week(30)])), "C2 refused changed"],
    [seenUpTo(7, edit("B7/g", "bot 2/ann", [set("card", "color", "red")])), "B7 saved at 8"],
    [asks("D1/a", "ben", undoRun(2)), "D1 saved at 9"],
    [seenUpTo(8, edit("C3/c", "cat 3/ben", [week(30)])), "C3 refused changed"],
    [seenUpTo(8, edit("C4/d", "cat 3/ben", [set("card", "color", "blue")])), "C4 refused changed"],
    [seenUpTo(8, edit("C5/e", "cat 3/ben", [set("card", "size", 1)])), "C5 refused changed"],
    [seenUpTo(9, edit("C6/f", "cat 3/ben", [set("card", "size", 1)])), "C6 saved at 10"],
    [seenUpTo(1, edit("B8/h", "bot 2/ann", [week(1)])), "B8 refused runEnded"],
  ];

  const { core, open, says } = await newLog(...start);

  for (const [asked, answer] of steps) {
    expect(says(asked)).toBe(answer);
  }

  expect(cardIn(core)).toEqual({ title: "A", week: 20, size: 1 });

  const again = await open();

  expect(cardIn(again)).toEqual(cardIn(core));

  const later: ReadonlyArray<[asked: Proposal, answer: string]> = [
    [seenUpTo(8, edit("C7/g", "cat 3/ben", [week(1)])), "C7 refused changed"],
    [seenUpTo(8, edit("C8/h", "cat 3/ben", [set("card", "color", "red")])), "C8 refused changed"],
    [seenUpTo(8, edit("C9/i", "cat 3/ben", [set("card", "title", "C")])), "C9 refused changed"],
    [seenUpTo(9, edit("C10/j", "cat 3/ben", [week(1)])), "1 to store after 10"],
  ];

  for (const [asked, answer] of later) {
    expect(brief(again, decide(asked))).toBe(answer);
  }
});

const old = (asked: Proposal): Proposal => ({ ...asked, seenCountsTo: 1 });

test("what an agent saw before a restore, as in the specification", async () => {
  const start = entry("S1/s", "ann", [
    created("card", { week: 10 }),
    created("other", { week: 10 }),
  ]);

  const { says } = await newLog(start, started("B1/a", "bot 2/ann"));

  expect(says(old(seenUpTo(2, edit("B2/b", "bot 2/ann", [week(21)]))))).toBe("B2 refused changed");
  expect(says(old(seenUpTo(1, edit("B3/c", "bot 2/ann", [set("other", "week", 11)]))))).toBe(
    "B3 saved at 3",
  );
  expect(says(seenUpTo(3, edit("B4/d", "bot 2/ann", [week(11)])))).toBe("B4 saved at 4");
});

const begun = [
  entry("S1/s", "ann", [created("card", { title: "A", week: 10 }), created("empty")]),
  started("B1/a", "bot 2/ann"),
];

const bot = (seen: number, ...asked: ReadonlyArray<Change>) =>
  seenUpTo(seen, edit("B2/b", "bot 2/ann", asked));

test.each<[what: string, asked: Proposal, answer: string]>([
  ["above the head before the edit", bot(3, week(11)), "refused changed"],
  ["above the head, and deletes", bot(3, remove("card")), "refused changed"],
  ["at the head", bot(2, week(11)), "saved at 3"],
  ["at the write", bot(1, week(11)), "saved at 3"],
  ["before the write", bot(0, week(11)), "refused changed"],
  ["nothing of an object that is not there", bot(9, set("x", "week", 1)), "refused objectMissing"],
  ["nothing of what it creates", bot(9, create("new", { week: 1 })), "saved at 3"],
  ["nothing of a new field", bot(0, set("card", "size", 1)), "saved at 3"],
  ["nothing of an object without fields", bot(0, remove("empty")), "saved at 3"],
  ["one of two objects", bot(0, set("empty", "x", 1), week(11)), "refused changed"],
  [
    "what only an earlier change of the edit made",
    bot(0, remove("empty"), create("n"), set("n", "x", 1)),
    "saved at 3",
  ],
])("an agent that has seen %s", async (_, asked, answer) => {
  expect((await newLog(...begun)).says(asked)).toBe(`B2 ${answer}`);
});

test("a person is not asked what they have seen", async () => {
  const { says } = await newLog(...begun);

  expect(says(seenUpTo(9, edit("S2/b", "ben", [week(11)])))).toBe("S2 saved at 3");
  expect(says(seenUpTo(0, edit("S3/c", "ben", [remove("card")])))).toBe("S3 saved at 4");
});

test("a refused edit leaves who wrote what, and when, as it was", async () => {
  const { says } = await newLog(...begun, started("C1/a", "cat 3/ben"));

  expect(says(edit("S2/b", "ann", [week(20), set("card", "size", 1), create("card")]))).toBe(
    "S2 refused objectExists",
  );
  expect(says(seenUpTo(1, edit("C2/b", "cat 3/ben", [set("card", "size", 2)])))).toBe(
    "C2 saved at 4",
  );
  expect(says(seenUpTo(1, edit("C3/c", "cat 3/ben", [week(30)])))).toBe("C3 saved at 5");
  expect(says(seenUpTo(4, edit("B2/b", "bot 2/ann", [remove("card")])))).toBe("B2 refused changed");
});

test("a group that is dropped takes its positions with it", async () => {
  const { core, says } = await newLog(...begun);

  tell(core, decide(edit("S2/b", "ann", [week(20)])));
  expect(brief(core, dropped(3, "forget"))).toBe("nothing");
  expect(says(seenUpTo(2, edit("B2/b", "bot 2/ann", [week(11)])))).toBe("B2 saved at 3");
});

test("two edits of one group see each other", async () => {
  const { core } = await newLog(...begun);

  tell(core, decide(edit("S2/b", "ann", [week(20)]), bot(2, week(11))));
  expect(brief(core, stored(3))).toBe("S2 saved at 3, B2 refused changed");
});

test("a page shows its guess only as far as the agent has seen", async () => {
  const { core } = await newLog(...begun);

  tell(core, preview(edit("S2/b", "ann", [week(20)]), bot(2, week(11))));
  expect(shown(core)["card"]).toEqual({ title: "A", week: 20 });
  tell(core, preview(bot(2, week(11))));
  expect(shown(core)["card"]).toEqual({ title: "A", week: 11 });
});

test("a run can end because it failed", async () => {
  const { log, open, says } = await newLog(...begun);

  expect(says(asks("B2/b", "bot 2/ann", endRun(2, "failed")))).toBe("B2 saved at 3");
  expect(log.at(-1)).toEqual(bytesOf(ended("B2/b", "bot 2/ann", 2, "failed")));
  await open();
  expect(says(seenUpTo(2, edit("B3/c", "bot 2/ann", [week(11)])))).toBe("B3 refused runEnded");
});
