import type { Edit, Proposal } from "./messages.ts";
import { mostRefusals } from "./model.ts";
import type { Op } from "./run.ts";
import {
  ann,
  bot,
  decide,
  each,
  forget,
  make,
  preview,
  reloaded,
  set,
  Story,
  stored,
  together,
  tooLarge,
} from "./story.ts";

const refusals = (clientId: string, count: number): ReadonlyArray<Proposal> => {
  const { edit } = new Story(clientId);

  return Array.from({ length: count }, () => edit(ann));
};

const sets = (clientId: string, objectId: string): Proposal =>
  new Story(clientId).edit(ann, set(objectId, "x"));

const from = (clientId: string, number: number, edit: Partial<Edit>): Proposal =>
  new Story(clientId, number).with(ann, edit);

const first = sets("first", "later");
const second = sets("second", "none");
const start = new Story("start").start(bot(0));
const undoOnce = new Story("undo").undo(ann, 1);
const undoAgain = new Story("again").undo(ann, 1);
const create = new Story("create").edit(ann, make("later"));

const oneTooMany: ReadonlyArray<Op> = [
  each(start, undoOnce),
  each(first, undoAgain, second),
  together(...refusals("fill", mostRefusals - 3)),
  each(create, first, undoAgain),
  each(from("one", 1, {})),
  each(first),
  each(from("one", 2, {})),
  each(undoAgain, second),
  [reloaded],
  each(first, undoAgain, second),
].flat();

const inAGroup: ReadonlyArray<Op> = [
  each(start, undoOnce),
  each(first, undoAgain, second),
  together(...refusals("fill", mostRefusals - 3)),
  [
    decide(...refusals("one", 3), create, first, undoAgain, second),
    forget,
    decide(first, undoAgain, second),
    decide(...refusals("one", 1), create, ...refusals("two", 1), first, second, undoAgain),
    stored,
    preview(first, undoAgain, second),
    decide(second),
    decide(first),
    stored,
  ],
].flat();

const tooLargeOnes: ReadonlyArray<Op> = [
  each(first, second),
  together(...refusals("fill", mostRefusals - 2)),
  [decide(create, sets("other", "later")), tooLarge],
  each(create, second, first),
].flat();

const savedOnesStay: ReadonlyArray<Op> = [
  each(from("mixed", 1, { changes: [make("card")] }), from("mixed", 2, {})),
  together(...refusals("fill", mostRefusals - 1)),
  each(from("mixed", 3, {}), from("mixed", 1, { changes: [make("card")] })),
  each(from("mixed", 2, { changes: [set("card", "x")] })),
  each({ ...from("mixed", 4, { changes: [set("card", "x")] }), oldestOpenEdit: 4 }),
  each(...refusals("free", 1), ...refusals("more", 1)),
].flat();

export const refusalCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "refusals: the oldest one goes, and its edit is decided again": oneTooMany,
  "refusals: none goes while a group is open": inAGroup,
  "refusals: those of a batch that is too large count": tooLargeOnes,
  "refusals: a saved answer never goes in place of one": savedOnesStay,
};
