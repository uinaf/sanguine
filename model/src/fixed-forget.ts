import { longestMemory } from "./forgetting.ts";
import { lastNumber } from "./messages.ts";
import type { Proposal } from "./messages.ts";
import type { InputOp, Op } from "./run.ts";
import {
  ann,
  ben,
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
  { tag: "decide", proposals, savedAt },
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

const digestOf = (byte: number): Uint8Array => new Uint8Array(32).fill(byte);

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

const numbersAgain = (): ReadonlyArray<Op> => {
  const [a, again] = [new Story("A"), new Story("A")];
  const made = a.edit(ann, make("card"));
  const later = a.edit(ann, set("card", "x"));
  const one = again.with(ben, { digest: digestOf(1), changes: [set("card", "y")] });
  const two = again.with(ben, { digest: digestOf(2), changes: [set("card", "y", whole(2))] });

  return [
    ...at(first, made, later),
    ...at(first + 1, one),
    forgetClients(dayAfter(first) + 1),
    stored,
    preview(one),
    ...at(dayAfter(first) + 2, one),
    ...at(dayAfter(first) + 3, made, one, two),
    ...snapshot,
    ...at(dayAfter(first) + 4, later, one, two),
    reloaded,
    forgetClients(lastNumber),
    stored,
    ...at(lastNumber, made, later, one, two),
  ];
};

const onlyRefused = (): ReadonlyArray<Op> => {
  const [a, r, other] = [new Story("A"), new Story("R"), new Story("R")];
  const refused = r.edit(ben, set("gone", "x"));

  return [
    ...at(first, a.edit(ann, make("card")), refused),
    forgetClients(dayAfter(first) + 1),
    stored,
    ...at(
      dayAfter(first) + 2,
      other.with(ben, { digest: digestOf(1), changes: [set("card", "x")] }),
    ),
    ...at(dayAfter(first) + 3, refused),
  ];
};

const olderThanTheEntryBefore = (): ReadonlyArray<Op> => {
  const [a, b] = [new Story("A"), new Story("B")];

  return [
    ...at(first, a.edit(ann, make("card"))),
    ...at(dayAfter(first) + 500, b.edit(ben, set("card", "x"))),
    load(1, dayAfter(first)),
    load(1, dayAfter(first) + 1),
    ...snapshot,
    forgetClients(dayAfter(first) + 1),
    ...at(dayAfter(first) + 2, a.edit(ann, set("card", "y"))),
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
  "forget: a new edit with a number from before": numbersAgain(),
  "forget: a client with only refusals stays": onlyRefused(),
  "forget: with an older time than the entry before": olderThanTheEntryBefore(),
  "forget: loaded, also wrong ones": loaded(),
};
