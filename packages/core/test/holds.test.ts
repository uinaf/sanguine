import { type Entry, KeptReason } from "@sanguine.build/proto/v1";
import { is, string } from "valibot";
import { expect, test } from "vite-plus/test";

import type { Proposal } from "../gen/core.ts";
import {
  asks,
  brief,
  bytesOf,
  create,
  created,
  decideWhile,
  dropped,
  edit,
  ended,
  entry,
  line,
  load,
  newCore,
  type Plain,
  plainFields,
  preview,
  remove,
  seenUpTo,
  set,
  started,
  stored,
  tell,
  undone,
  undoRun,
  view,
} from "./words.ts";

async function newLog(...entries: ReadonlyArray<Entry>) {
  const log = [...entries];

  const open = async () => {
    const core = await newCore();

    expect(tell(core, load(0, ...log.map(bytesOf)))).toBe("nothing");

    return core;
  };

  const core = await open();

  const says = (held: ReadonlyArray<string>, ...group: ReadonlyArray<Proposal>): string => {
    const said = tell(core, decideWhile(held, ...group));

    if (is(string(), said)) {
      return said;
    }

    if ("toStore" in said) {
      log.push(...said.toStore);

      return brief(core, stored(log.length));
    }

    return "answers" in said ? said.answers.join() : "no answer";
  };

  return { core, log, open, says };
}

const cardIn = (core: Awaited<ReturnType<typeof newCore>>): Record<string, Plain> =>
  Object.fromEntries(view(core, "confirmed").whole.objects.map(plainFields))["card"] ?? {};

const week = (to: number) => set("card", "week", to);

const begun = [
  entry("S1/s", "ann", [created("card", { week: 10, title: "A" })]),
  started("B1/a", "bot 2/ann"),
];

const bot = (name: string, seen: number, ...changes: Parameters<typeof edit>[2]) =>
  seenUpTo(seen, edit(name, "bot 2/ann", changes));

test("what somebody holds, as in the specification", async () => {
  const { core, log, open, says } = await newLog(...begun);

  expect(says(["card"], bot("B2/b", 2, week(11)))).toBe("B2 refused held");
  expect(says(["card"], edit("S2/b", "ann", [week(20)]))).toBe("S2 saved at 3");
  expect(says(["card"], bot("B3/c", 2, week(11)))).toBe("B3 refused held");
  expect(says([], bot("B4/d", 2, week(11)))).toBe("B4 refused changed");
  expect(says([], bot("B5/e", 3, week(21), set("card", "title", "B")))).toBe("B5 saved at 4");
  expect(says([], edit("S3/c", "ann", [set("card", "title", "C")]))).toBe("S3 saved at 5");
  expect(
    says(["card", "gone"], bot("B6/f", 5, remove("gone")), bot("B7/g", 5, create("card"))),
  ).toBe("B6 refused objectMissing,B7 refused objectExists");
  expect(says(["card"], asks("D1/a", "ben", undoRun(2)))).toBe("D1 saved at 6");
  expect(log.at(-1)).toEqual(
    undone("D1/a", "ben", 2, line("card", {}, { title: "ann", week: { held: "bot 2/ann" } })),
  );
  expect(cardIn(core)).toEqual({ week: 21, title: "C" });
  expect(says([], asks("D2/b", "ben", undoRun(2)))).toBe("D2 undone at 6");
  expect(cardIn(await open())).toEqual(cardIn(core));
});

test.each<[what: string, held: ReadonlyArray<string>, asked: Proposal, answer: string]>([
  ["a field of it", ["card"], bot("B2/b", 2, week(1)), "refused held"],
  ["a new field of it", ["card"], bot("B2/b", 2, set("card", "x", 1)), "refused held"],
  ["the whole object", ["card"], bot("B2/b", 2, remove("card")), "refused held"],
  ["it in a later change", ["card"], bot("B2/b", 2, create("new"), week(1)), "refused held"],
  ["another object", ["car", "cards"], bot("B2/b", 2, week(1)), "saved at 3"],
  [
    "an object that only this edit made",
    ["new"],
    bot("B2/b", 2, create("new"), set("new", "x", 1)),
    "saved at 3",
  ],
])("an agent changes %s while somebody holds something", async (_, held, asked, answer) => {
  expect((await newLog(...begun)).says(held, asked)).toBe(`B2 ${answer}`);
});

test("a hold counts for the objects that the group itself made or removed", async () => {
  const { says } = await newLog(...begun);

  expect(
    says(
      ["card", "new"],
      edit("S2/b", "ann", [create("new"), remove("card")]),
      bot("B2/b", 2, set("new", "x", 1)),
      bot("B3/c", 2, week(1)),
    ),
  ).toBe("S2 saved at 3, B2 refused held, B3 refused objectDeleted");
});

test("a refusal for a hold is remembered, and changes nothing", async () => {
  const { core, says } = await newLog(...begun);
  const before = view(core, "confirmed").whole.objects;
  const asked = bot("B2/b", 2, week(11));

  expect(says(["card"], asked)).toBe("B2 refused held");
  expect(says([], asked)).toBe("B2 refused held");
  expect(view(core, "confirmed").whole.objects).toEqual(before);
});

test("nothing is held in a guess, and in the next group", async () => {
  const { core, says } = await newLog(...begun);

  tell(core, decideWhile(["card"], edit("S2/b", "ann", [week(20)])));
  expect(brief(core, dropped(3, "forget"))).toBe("nothing");
  expect(brief(core, preview(bot("B2/b", 2, week(11))))).toBe("nothing");
  expect(cardIn(core)).toEqual({ week: 10, title: "A" });
  expect(says([], bot("B2/b", 2, week(11)))).toBe("B2 saved at 3");
});

test("an undo puts back what nobody holds, whoever asks for it", async () => {
  const { core, log, open, says } = await newLog(
    entry("S1/s", "ann", [created("a", { x: 1 }), created("b", { x: 1, y: 1 })]),
    started("B1/a", "bot 2/ann"),
  );

  says([], bot("B2/b", 2, set("a", "x", 2), set("b", "x", 2), set("b", "y", 2), set("b", "z", 2)));
  says([], edit("S2/b", "ann", [set("b", "y", 3)]));
  expect(says(["b"], asks("B3/c", "bot 2/ann", undoRun(2)))).toBe("B3 saved at 5");
  expect(log.at(-1)).toEqual(
    undone(
      ...(["B3/c", "bot 2/ann", 2] as const),
      line("a", { x: [1, "ann"] }),
      line("b", {}, { x: { held: "bot 2/ann" }, y: "ann", z: { held: "bot 2/ann" } }),
    ),
  );

  const again = await open();

  for (const each of [core, again]) {
    expect(view(each, "confirmed").whole.objects.map(plainFields)).toEqual([
      ["a", { x: 1 }],
      ["b", { x: 2, y: 3, z: 2 }],
    ]);
  }
});

test("an edit in a run that is over hears that first, also about a held object", async () => {
  const { says } = await newLog(...begun, ended("B9/z", "bot 2/ann", 2));

  expect(says(["card"], bot("B2/b", 3, week(11)))).toBe("B2 refused runEnded");
});

test.each([
  ["held", ["card"], "held"],
  ["free, but full", [], "objectFull"],
] as const)("what an undo leaves in an object that is %s has a reason", async (_, held, reason) => {
  const large = "a".repeat(65_536);
  const longs = Object.fromEntries(["a", "b", "c"].map((name) => [name, large]));

  const { log, says } = await newLog(
    entry("S1/s", "ann", [created("card", { ...longs, d: "d".repeat(60_000) })]),
    started("B1/a", "bot 2/ann"),
  );

  expect(says([], bot("B2/b", 2, set("card", "d", 1)))).toBe("B2 saved at 3");
  expect(says([], edit("S2/b", "ann", [set("card", "e", "e".repeat(60_000))]))).toBe(
    "S2 saved at 4",
  );
  expect(says(held, asks("D1/a", "ben", undoRun(2)))).toBe("D1 saved at 5");
  expect(log.at(-1)).toEqual(
    undone("D1/a", "ben", 2, (place) => ({
      ...line("card", {})(place),
      keptFields: [{ field: "d", reason: KeptReason[reason], writer: place("bot 2/ann") }],
    })),
  );
});
