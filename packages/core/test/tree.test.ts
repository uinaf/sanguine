import type { Change, Entry } from "@sanguine.build/proto/v1";
import { is, string } from "valibot";
import { expect, test } from "vite-plus/test";

import type { Proposal } from "../gen/core.ts";
import type { Core } from "../src/core.ts";
import {
  brief,
  bytesOf,
  createAt,
  created,
  decideWhile,
  edit,
  entry,
  load,
  loadPart,
  move,
  newCore,
  preview,
  remove,
  seenUpTo,
  set,
  setOrder,
  setPoint,
  started,
  stored,
  takeAll,
  tell,
  view,
} from "./words.ts";

function placesIn(core: Core): Record<string, string> {
  return Object.fromEntries(
    view(core, "confirmed").whole.objects.map(({ id, place, point, placeWriter, pointWriter }) => [
      id,
      `${place.parentId || "top"} ${Buffer.from(place.order).toString("hex")} by ${placeWriter}, ${point.x} ${point.y} by ${pointWriter}`,
    ]),
  );
}

async function newLog(...entries: ReadonlyArray<Entry>) {
  const log = [...entries];
  const core = await newCore();

  expect(tell(core, load(0, ...log.map(bytesOf)))).toBe("nothing");

  const says = (held: ReadonlyArray<string>, ...group: ReadonlyArray<Proposal>): string => {
    const said = tell(core, decideWhile(held, ...group));

    if (is(string(), said)) {
      return said;
    }

    if ("toStore" in said) {
      log.push(...said.toStore);

      return brief(core, stored(log.length));
    }

    return "answers" in said ? said.answers.join(", ") : "no answer";
  };

  let count = 0;

  const save = (author: string, ...changes: ReadonlyArray<Change>): string => {
    count += 1;

    return says([], seenUpTo(log.length, edit(`E${count}/x`, author, changes))).replace(
      /^E\d+ /u,
      "",
    );
  };

  const alike = async (): Promise<void> => {
    const loaded = await newCore();

    expect(tell(loaded, load(0, ...log.map(bytesOf)))).toBe("nothing");
    expect(view(loaded, "confirmed").whole.objects).toEqual(view(core, "confirmed").whole.objects);

    const opened = await newCore();

    for (const part of takeAll(core)) {
      expect(brief(opened, loadPart(part))).toBe("nothing");
    }

    expect(view(opened, "confirmed").whole.objects).toEqual(view(core, "confirmed").whole.objects);
  };

  return { core, log, says, save, alike };
}

test("a group changes while others work with it, as in the specification", async () => {
  const { core, log, save, alike } = await newLog();

  expect(
    save(
      "ann",
      createAt("q", {}),
      createAt("p", { in: "q" }),
      createAt("s", { in: "q", order: "90" }),
    ),
  ).toBe("saved at 1");
  expect(save("ann", setOrder("s", "70", "q"))).toBe("saved at 2");
  expect(save("ben", setPoint("s", 64, "q"))).toBe("saved at 3");
  expect(placesIn(core)["s"]).toBe("q 70 by ann, 64 0 by ben");
  expect(save("ann", move("p", { order: "90", x: 640 }))).toBe("saved at 4");
  expect(placesIn(core)["p"]).toBe("top 90 by ann, 640 0 by ann");
  await alike();

  expect(save("ben", remove("p", "q"), remove("s", "q"), remove("q"))).toBe("refused moved");
  expect(save("ben", remove("s", "q"), remove("q"))).toBe("saved at 5");
  expect(save("ann", createAt("t", { in: "q" }))).toBe("refused parentDeleted");
  expect(save("ann", createAt("r", { in: "p" }), move("p", { in: "r" }))).toBe("refused wouldLoop");
  expect(placesIn(core)).toEqual({ p: "top 90 by ann, 640 0 by ann" });
  await alike();

  const changes = log.flatMap(({ kind }) => (kind.case === "edit" ? kind.value.changes : []));

  expect(changes.slice(3)).toMatchObject([
    {
      kind: {
        case: "orderSet",
        value: { objectId: "s", replaced: Uint8Array.of(0x90), replacedWriter: 1 },
      },
    },
    {
      kind: {
        case: "pointSet",
        value: { objectId: "s", replaced: { x: 0, y: 0 }, replacedWriter: 2 },
      },
    },
    {
      kind: {
        case: "moved",
        value: { replacedPlace: { parentId: "q" }, replacedPoint: { x: 0, y: 0 } },
      },
    },
    { kind: { case: "deleted", value: { ancestors: [{ id: "q", point: { x: 0, y: 0 } }] } } },
    { kind: { case: "deleted", value: { ancestors: [] } } },
  ]);
});

const bot = (...changes: ReadonlyArray<Change>): Proposal =>
  seenUpTo(2, edit("B2/b", "bot 1/ben", changes));

async function withHolds() {
  const log = await newLog(started("B1/a", "bot 1/ben"));

  log.save(
    "ann",
    createAt("q", {}),
    createAt("r", {}),
    createAt("p", { in: "q" }),
    createAt("s", { in: "q" }),
  );

  return log;
}

test.each<[what: string, held: string, change: Change, answer: string]>([
  ["the point of a held object", "p", setPoint("p", 1, "q"), "refused held"],
  ["the point of an object around it", "p", setPoint("q", 1), "refused held"],
  ["the point of an object beside it", "p", setPoint("s", 1, "q"), "saved at 3"],
  ["a new object beside it", "p", createAt("t", { in: "q" }), "saved at 3"],
  ["a new object in it", "p", createAt("u", { in: "p" }), "refused held"],
  ["a move into it", "q", move("r", { in: "q" }), "refused held"],
  ["a move out of it", "q", move("s", {}), "refused held"],
  ["the order inside it", "q", setOrder("s", "70", "q"), "refused held"],
  ["a delete inside it", "q", remove("s", "q"), "refused held"],
  ["an object that is nowhere near", "q", setPoint("r", 1), "saved at 3"],
])("a hold in the tree and %s", async (_, held, change, answer) => {
  const { says } = await withHolds();

  expect(says([held], bot(change))).toBe(`B2 ${answer}`);
});

test("a hold covers what the group itself moved into it, and no longer what left it", async () => {
  const into = await withHolds();

  expect(
    into.says(["q"], edit("S1/a", "ann", [move("r", { in: "q" })]), bot(set("r", "x", 1))),
  ).toBe("S1 saved at 3, B2 refused held");
  expect(
    into.says([], seenUpTo(2, edit("B3/c", "bot 1/ben", [setPoint("r", 1)]))),
    "it has not seen the move",
  ).toBe("B3 refused changed");

  const out = await withHolds();

  expect(out.says(["p"], edit("S1/a", "ann", [move("p", {})]), bot(setPoint("q", 1)))).toBe(
    "S1 saved at 3, B2 saved at 4",
  );

  const back = await withHolds();

  expect(
    back.says(["p"], edit("S1/a", "ann", [move("p", {}), remove("none")]), bot(setPoint("q", 1))),
    "a refused edit moves nothing",
  ).toBe("S1 refused objectMissing, B2 refused held");
});

const botMoves = (number: number, id: string, from = "") =>
  seenUpTo(2, edit(`B${number}/x`, "bot 1/ben", [setPoint(id, number, from)]));

test("a frame around two held cards is covered until both have left it", async () => {
  const { says } = await newLog(
    started("P1/p", "bot 1/ben"),
    entry("P2/p", "ann", [
      created("g"),
      created("f", {}, "card", { in: "g" }),
      created("a", {}, "card", { in: "f" }),
      created("b", {}, "card", { in: "f" }),
    ]),
  );

  expect(
    says(
      ["a", "b"],
      ...[botMoves(1, "f", "g"), edit("S1/x", "ann", [move("a", {})]), botMoves(2, "f", "g")],
      ...[botMoves(3, "g"), edit("S2/x", "ann", [move("b", {})]), botMoves(4, "f", "g")],
      ...[botMoves(5, "g"), edit("S3/x", "ann", [move("a", { in: "f" })]), botMoves(6, "g")],
    ),
  ).toBe(
    [
      ...["B1 refused held", "S1 saved at 3", "B2 refused held"],
      ...["B3 refused held", "S2 saved at 4", "B4 saved at 5"],
      ...["B5 saved at 6", "S3 saved at 7", "B6 refused held"],
    ].join(", "),
  );
});

const chain = (from: number, to: number): Array<Change> =>
  Array.from({ length: to - from + 1 }, (_, index) => {
    const level = from + index;

    return createAt(`o${level}`, level === 1 ? {} : { in: `o${level - 1}` });
  });

test("64 levels are allowed and no more, also for what lies inside a moved object", async () => {
  const { save, alike } = await newLog();

  expect(save("ann", ...chain(1, 64))).toBe("saved at 1");
  expect(save("ann", createAt("o65", { in: "o64" }))).toBe("refused tooDeep");
  expect(save("ann", createAt("a", {}), createAt("b", { in: "a" }))).toBe("saved at 2");
  expect(save("ann", move("a", { in: "o63" }))).toBe("refused tooDeep");
  expect(save("ann", move("a", { in: "o62" }))).toBe("saved at 3");
  expect(save("ann", createAt("c", { in: "b" }))).toBe("refused tooDeep");
  await alike();
  expect(save("ann", move("a", {}))).toBe("saved at 4");
  expect(save("ann", remove("b", "a"), move("a", { in: "o63" }))).toBe("saved at 5");
  await alike();
});

test.each<[what: string, changes: ReadonlyArray<Change>, answer: string]>([
  ["a parent that is not there", [createAt("n", { in: "none" })], "refused parentMissing"],
  ["itself as its parent", [createAt("n", { in: "n" })], "refused parentMissing"],
  ["a move into itself", [move("q", { in: "q" })], "refused wouldLoop"],
  ["a move into its child", [move("q", { in: "p" })], "refused wouldLoop"],
  ["a delete with children", [remove("q")], "refused hasChildren"],
  ["the wrong parent before the children", [remove("q", "r")], "refused moved"],
  ["another parent in a move", [move("p", { in: "none" }, "r")], "refused moved"],
  ["a move that names none", [move("p", { in: "r" })], "saved at 3"],
  ["a delete after its children", [remove("p", "q"), remove("s", "q"), remove("q")], "saved at 3"],
  ["two that change places", [move("p", {}), move("q", { in: "p" })], "saved at 3"],
  ["two in the wrong order", [move("q", { in: "p" }), move("p", {})], "refused wouldLoop"],
  ["a move and then the old parent", [move("p", {}), setPoint("p", 1, "q")], "refused moved"],
])("%s", async (_, changes, answer) => {
  const { core, save, alike } = await withHolds();
  const before = placesIn(core);

  expect(save("cat", ...changes)).toBe(answer);

  if (answer !== "saved at 3") {
    expect(placesIn(core)).toEqual(before);
    expect(save("cat", remove("p", "q"), remove("s", "q"), remove("q"))).toBe("saved at 3");
  }

  await alike();
});

test("a guess that moves an object leaves nothing behind", async () => {
  const { core, save } = await withHolds();
  const before = placesIn(core);

  tell(core, preview(edit("G1/a", "ann", [move("p", { in: "r" }), remove("s", "q")])));

  expect(placesIn(core)).toEqual(before);
  expect(save("ann", remove("q"))).toBe("refused hasChildren");
  expect(save("ann", remove("r"))).toBe("saved at 3");
});
