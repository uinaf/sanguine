import { largestName } from "@sanguine.build/core/inside";
import type { Author, Change, Edit, Proposal } from "./messages.ts";
import { lastNumber } from "./messages.ts";
import type { Damage } from "./damage.ts";
import type { Op } from "./run.ts";
import {
  ann,
  ask,
  bot,
  decide,
  each,
  forget,
  make,
  preview,
  reloaded,
  set,
  stored,
  tooLarge,
  whole,
} from "./story.ts";
import { anyPass } from "./passes.ts";

const by =
  (author: Author, clientId: string) =>
  (number: number, oldest: number, work: ReadonlyArray<Change> | Edit["request"]): Proposal => ({
    ...anyPass,
    sender: author.agent
      ? { id: author.id, agent: { personId: author.agent.personId } }
      : { id: author.id },
    oldestOpenEdit: oldest,
    edit: {
      clientId,
      number,
      digest: new Uint8Array(32).fill(number % 251),
      run: author.agent?.run ?? 0,
      countsIn: "",
      ...largestName,
      ...(work && "kind" in work ? { changes: [], request: work } : { changes: work ?? [] }),
    },
  });

const inA = by(ann, "A");
const inB = by(ann, "B");

const card = [make("card")];

const x = (value: number, objectId = "card"): ReadonlyArray<Change> => [
  set(objectId, "x", whole(value)),
];

const start: Edit["request"] = {
  kind: { case: "startRun", value: { name: "Work", plannedObjects: 0 } },
};

const undo = (run: number): Edit["request"] => ({ kind: { case: "undoRun", value: { run } } });

const load = (damage: Damage, ...proposals: ReadonlyArray<Proposal>): Op => ({
  tag: "load",
  proposals,
  damage,
  afterOff: 0,
});

const example: ReadonlyArray<Op> = [
  each(inA(1, 1, card), inA(2, 2, x(1, "none")), inA(1, 2, card)),
  [decide(inA(5, 9, x(1))), forget],
  each(inA(5, 9, x(1)), inA(2, 1, x(1, "none")), inA(7, 3, x(2))),
  [reloaded],
  each(inA(2, 1, x(1, "none")), inA(5, 5, x(1))),
  [load("floor_one_lower", inA(8, 5, x(3))), load("floor_above_number", inA(8, 9, x(3)))],
].flat();

const other = (proposal: Proposal): Proposal => ({
  ...proposal,
  edit: { ...proposal.edit, digest: new Uint8Array(32).fill(255) },
});

const inBot = by(bot(0), "C");
const acting = by(bot(2), "C");

const nothingMovesIt: ReadonlyArray<Op> = [
  each(
    inA(1, 1, card),
    inBot(1, 1, start),
    acting(2, 1, x(1)),
    inA(3, 1, x(3)),
    inB(1, 1, undo(2)),
  ),
  [
    inA(9, 9, undo(2)),
    inA(3, 9, x(3)),
    other(inA(3, 9, x(3))),
    inA(10, 10, []),
    inA(11, 11, x(1, "none")),
    inA(12, 12, [...x(1), make("card")]),
    acting(9, 9, x(1)),
  ].flatMap((one) => [...each(one), ...each(inA(1, 1, card)), ...each(acting(2, 1, x(1)))]),
  [decide(inA(13, 13, x(3))), tooLarge],
  each(inA(1, 1, card)),
  [reloaded],
  each(inA(1, 1, card)),
].flat();

const requestsMoveIt: ReadonlyArray<Op> = [
  each(inBot(1, 1, start), inBot(2, 2, start), inBot(1, 1, start)),
  each(inA(1, 1, card), inA(3, 3, undo(2)), inA(1, 1, card)),
  each(inA(5, 4, { kind: { case: "endRun", value: { run: 1, reason: 1 } } }), inA(3, 1, undo(2))),
  [reloaded],
  each(inBot(1, 1, start), inA(1, 1, card), inA(3, 1, undo(2)), inA(5, 1, card)),
].flat();

const inOneGroup: ReadonlyArray<Op> = [
  decide(inA(1, 1, card), inA(3, 1, x(1)), inA(4, 4, x(4)), inA(3, 1, x(1)), inA(2, 1, x(2))),
  forget,
  decide(inA(1, 1, card), inA(3, 1, x(1)), inA(4, 4, x(4)), inA(3, 1, x(1)), inA(2, 1, x(2))),
  stored,
  decide(inA(6, lastNumber, x(6)), inA(5, 1, x(5)), inA(lastNumber, lastNumber, x(7))),
  stored,
  reloaded,
];

const inAGuess: ReadonlyArray<Op> = [
  load("none", inA(1, 1, card), inA(4, 3, x(4))),
  preview(inA(1, 1, card), inA(2, 1, x(2)), inA(3, 3, x(3)), inA(4, 3, x(4))),
  ask,
  preview(inA(6, 6, x(6)), inA(5, 5, x(5))),
  ask,
  preview(inBot(6, 6, start), by(ann, "C")(5, 5, x(5))),
  ask,
  preview(inA(6, 6, x(1, "none")), inA(5, 5, x(5))),
  ask,
  preview(inA(5, 5, x(5))),
  ask,
];

const damaged: ReadonlyArray<Op> = (
  ["floor_one_lower", "floor_above_number", "number_below_floor"] as const
).flatMap((damage) => [
  ...each(inA(1, 1, card), inBot(1, 1, start), inBot(2, 1, start)),
  ...each(inA(3, 3, x(3)), inBot(4, 4, start)),
  load(damage, inA(5, 3, x(5))),
  load(damage, inBot(5, 4, start)),
  load(damage, inA(5, 3, { kind: { case: "endRun", value: { run: 2, reason: 1 } } })),
  load(damage, inA(5, 3, undo(3))),
  { tag: "restart", landed: false, chunk: 1 } as const,
]);

export const floorCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "floor: what moves it": example,
  "floor: an answer without an entry leaves it": nothingMovesIt,
  "floor: a start, an end and an undo move it": requestsMoveIt,
  "floor: in one group": inOneGroup,
  "floor: in a guess": inAGuess,
  "floor: a damaged one is refused": damaged,
};
