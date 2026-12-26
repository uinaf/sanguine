import { longestMemory } from "./forgetting.ts";
import { lastNumber } from "./messages.ts";
import type { Proposal } from "./messages.ts";
import type { InputOp, Op } from "./run.ts";
import {
  ann,
  ben,
  decide,
  each,
  forget,
  forgetClients,
  make,
  preview,
  reloaded,
  set,
  stored,
  Story,
  tooLarge,
  whole,
} from "./story.ts";

const first = 1000;
const dayAfter = (time: number): number => time + longestMemory;

const at = (savedAt: number, ...proposals: ReadonlyArray<Proposal>): ReadonlyArray<Op> => [
  { ...decide(...proposals), savedAt } as Op,
  stored,
];

const snapshot: ReadonlyArray<Op> = [
  { tag: "part", turn: "start" },
  { tag: "part", turn: "rest" },
  { tag: "check", by: "replay", wrong: { tag: "nothing" } },
  { tag: "open", misfit: "none", after: 0, landed: false },
];

const load = (
  forgetsUpTo: number,
  savedAt: number,
  damage: Extract<InputOp, { tag: "load" }>["damage"] = "none",
): Op => ({ tag: "load", proposals: [], damage, afterOff: 0, savedAt, forgetsUpTo });

const from = (oldestOpenEdit: number, proposal: Proposal): Proposal => ({
  ...proposal,
  oldestOpenEdit,
});

const whoIsOld = (): ReadonlyArray<Op> => {
  const a = new Story("A");
  const b = new Story("B");
  const refused = new Story("R");
  const made = a.edit(ann, make("card"));
  const later = a.edit(ann, set("card", "x"));

  return [
    forgetClients(dayAfter(first)),
    ...at(first, made, refused.edit(ben, set("gone", "x")), a.edit(ann, set("gone", "x"))),
    ...at(first + 5, b.edit(ben, set("card", "y"))),
    forgetClients(dayAfter(first)),
    preview(later),
    forgetClients(dayAfter(first) + 1),
    forgetClients(dayAfter(first) + 1),
    forget,
    ...each(refused.edit(ben, set("gone", "y"))),
    forgetClients(dayAfter(first) + 1),
    tooLarge,
    forgetClients(dayAfter(first) + 1),
    ...[{ tag: "restart", landed: false, chunk: 0 } as const],
    forgetClients(dayAfter(first) + 1),
    stored,
    ...snapshot,
    forgetClients(dayAfter(first) + 1),
    ...at(dayAfter(first) + 2, made, later),
    ...at(dayAfter(first) + 3, from(3, a.edit(ann, set("card", "z")))),
    ...snapshot,
    reloaded,
    forgetClients(lastNumber),
    stored,
    forgetClients(lastNumber),
    ...snapshot,
  ];
};

/** The host gave an older time to a later entry. The order is that of the positions. */
const oldBehindYoung = (): ReadonlyArray<Op> => {
  const [a, b, c] = [new Story("A"), new Story("B"), new Story("C")];

  return [
    ...at(first, c.edit(ann, make("card"))),
    ...at(first + 500, a.edit(ann, set("card", "x"))),
    ...at(first, b.edit(ben, set("card", "y"))),
    forgetClients(dayAfter(first) + 1),
    stored,
    forgetClients(dayAfter(first) + 1),
    forgetClients(dayAfter(first) + 501),
    stored,
  ];
};

/** The time is that of the newest saved edit, and neither a refusal nor a repeat makes it newer. */
const newestCounts = (): ReadonlyArray<Op> => {
  const [a, b] = [new Story("A"), new Story("B")];
  const made = a.edit(ann, make("card"));

  return [
    ...at(first, made),
    ...at(first + 10, b.edit(ben, set("card", "y"))),
    ...at(first + 20, made, a.edit(ann, set("gone", "x"))),
    ...snapshot,
    forgetClients(dayAfter(first) + 1),
    forget,
    ...at(first + 20, a.edit(ann, set("card", "x"))),
    forgetClients(dayAfter(first) + 11),
    stored,
    forgetClients(dayAfter(first) + 20),
    forgetClients(dayAfter(first) + 21),
    stored,
  ];
};

/** A clock jumps ahead, and a page is forgotten that has edits on their way. */
const tooEarly = (): ReadonlyArray<Op> => {
  const a = new Story("A");
  const made = a.edit(ann, make("card"));
  const lost = a.edit(ann, set("card", "x", whole(2)));
  const open = a.edit(ann, set("card", "y", whole(3)));
  const next = a.edit(ann, set("card", "x", whole(4)));

  return [
    ...at(first, made),
    ...at(first + 1, from(2, lost)),
    preview(lost, open),
    forgetClients(lastNumber - 1),
    stored,
    preview(from(2, lost), from(2, open)),
    ...at(lastNumber - 1, from(2, lost), from(2, open)),
    ...at(lastNumber - 1, from(2, lost), from(2, open), from(2, next)),
    ...snapshot,
    reloaded,
    ...at(lastNumber - 1, from(2, lost), from(2, open), from(2, next)),
  ];
};

const loaded = (): ReadonlyArray<Op> => {
  const [a, b] = [new Story("A"), new Story("B")];
  const old = dayAfter(first);

  return [
    load(1, old + 1),
    ...at(first, a.edit(ann, make("card"))),
    ...at(first + 1, b.edit(ben, set("card", "x"))),
    ...at(first + 2, a.edit(ann, set("card", "y"))),
    load(1, old + 100),
    load(2, old + 1),
    load(3, old + 2),
    load(4, old + 100),
    load(5, old + 100),
    load(3, old + 100, "format_older"),
    load(3, old + 100, "access_with_writer"),
    load(3, old + 100, "unknown_field"),
    ...at(old + 101, a.edit(ann, set("card", "z"))),
    ...snapshot,
    forgetClients(old + 200),
    ...at(old + 201, b.edit(ben, set("card", "x", whole(7)))),
    load(6, 2 * old + 1000),
  ];
};

export const forgetCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "forget: who is old": whoIsOld(),
  "forget: an old client behind a younger one": oldBehindYoung(),
  "forget: only the newest saved edit counts": newestCounts(),
  "forget: too early, with edits on their way": tooEarly(),
  "forget: loaded, also wrong ones": loaded(),
};
