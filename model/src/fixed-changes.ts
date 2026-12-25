import { idLimit, lastNumber, maxCount } from "./messages.ts";
import type { Change, Proposal } from "./messages.ts";
import type { Question } from "./host.ts";
import type { InputOp, Op } from "./run.ts";
import { valueOf } from "./values.ts";

const edit = (
  clientId: string,
  number: number,
  changes: ReadonlyArray<Change>,
  { digest = number, oldest = 1 } = {},
): Proposal => ({
  sender: { id: "ann" },
  oldestOpenEdit: oldest,
  seenCountsTo: 0,
  edit: { clientId, number, digest: new Uint8Array(32).fill(digest), changes, run: 0, seenIn: "" },
});

const make = (objectId: string): Change => ({
  kind: { case: "create", value: { objectId, type: "t", fields: [] } },
  seenUpTo: 0,
});

const set = (objectId: string, value = 1): Change => ({
  kind: {
    case: "setField",
    value: { objectId, field: { name: "x", value: valueOf({ case: "whole", value }) } },
  },
  seenUpTo: 0,
});

const remove = (objectId: string): Change => ({
  kind: { case: "delete", value: { objectId } },
  seenUpTo: 0,
});

const askAfter = (after: Question["after"], isLost = false): Op => ({
  tag: "changes",
  after,
  isLost,
});

const ask = askAfter("own");
const lost = askAfter("own", true);
const everything = askAfter("zero");

const load = (...proposals: ReadonlyArray<Proposal>): InputOp => ({
  tag: "load",
  proposals,
  damage: "none",
  afterOff: 0,
});

const preview = (...proposals: ReadonlyArray<Proposal>): InputOp => ({ tag: "preview", proposals });
const decide = (...proposals: ReadonlyArray<Proposal>): InputOp => ({ tag: "decide", proposals });
const stored: InputOp = { tag: "stored", headOff: 0 };
const forget: InputOp = { tag: "dropped", headOff: 0, answer: "forget" };
const tooLarge: InputOp = { tag: "dropped", headOff: 0, answer: "tooLarge" };
const strange: InputOp = { tag: "strange", what: "empty" };
const reloaded: Op = { tag: "restart", landed: false, chunk: 0 };

const numbers = (from: number, to: number): ReadonlyArray<number> =>
  Array.from({ length: to - from }, (_, at) => from + at);

const inEdits = (
  clientId: string,
  ids: ReadonlyArray<string>,
  size: number,
  change: (id: string) => ReadonlyArray<Change>,
  first = 1,
): ReadonlyArray<Proposal> =>
  numbers(0, Math.ceil(ids.length / size)).map((at) =>
    edit(clientId, first + at, ids.slice(at * size, (at + 1) * size).flatMap(change), {
      digest: (first + at) % 251,
    }),
  );

const short = (at: number): string => `n${at}`;
export const longId = (at: number): string => String(at).padStart(idLimit, "0");

export const guess = (from: number, to: number, name = short): ReadonlyArray<Proposal> =>
  inEdits("A", numbers(from, to).map(name), 1500, (id) => [make(id), remove(id)]);

const limit = maxCount.listedIds;

const loadAll = (
  from: number,
  to: number,
  change: (id: string) => Change,
  first: number,
): InputOp =>
  load(...inEdits("B", numbers(from, to).map(longId), 1500, (id) => [change(id)], first));

/** Entries list ids too. This takes minutes, so only the daily run has it. */
export const wideChangesCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "changes: more ids in entries than the core lists": [
    ask,
    loadAll(0, 40_000, make, 1),
    loadAll(40_000, 80_000, make, 101),
    ask,
    loadAll(0, 40_000, (id) => set(id), 201),
    loadAll(20_000, limit, (id) => set(id), 301),
    ask,
    loadAll(0, limit + 1, remove, 401),
    ask,
  ],
};

export const changesCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "changes: the first answer, and one after each input": [
    ask,
    ask,
    load(edit("B", 1, [make("a"), make("b")])),
    ask,
    load(edit("B", 2, [set("a")])),
    ask,
    load(edit("B", 3, [remove("b")])),
    { tag: "strange", what: "unknown_in_changes" },
    ask,
    ask,
  ],
  "changes: two loads before one answer": [
    load(edit("B", 1, [make("a"), make("b"), make("c")])),
    ask,
    load(edit("B", 2, [set("a")])),
    load(edit("B", 3, [remove("b")])),
    ask,
  ],
  "changes: each way a preview ends": [
    load(edit("B", 1, [make("a"), make("b")])),
    ask,
    preview(edit("A", 1, [set("a"), make("n")])),
    ask,
    preview(edit("A", 2, [set("b", 2)])),
    ask,
    load(edit("B", 2, [make("c")])),
    ask,
    preview(edit("A", 1, [set("a", 3)])),
    ask,
    load(),
    ask,
    preview(edit("A", 1, [set("a", 3), make("m")])),
    ask,
    decide(),
    ask,
    preview(edit("A", 1, [set("a", 4)])),
    ask,
    decide(edit("A", 3, [])),
    ask,
    preview(edit("A", 4, [set("a", 4)])),
    ask,
    decide(edit("A", 5, [set("b", 4)])),
    ask,
  ],
  "changes: a preview from before the first answer": [
    load(edit("B", 1, [make("a")])),
    preview(edit("A", 1, [set("a"), make("n")])),
    ask,
    preview(),
    ask,
  ],
  "changes: guesses that are refused": [
    load(edit("B", 1, [make("a"), make("b")])),
    ask,
    preview(
      edit("A", 1, [set("a"), set("none")]),
      edit("A", 2, [make("a")]),
      edit("A", 3, [set("b", 5)]),
    ),
    ask,
  ],
  "changes: an open edit that is saved by now": [
    load(edit("B", 1, [make("a"), make("b")])),
    ask,
    preview(edit("A", 1, [set("a")]), edit("A", 2, [set("b")])),
    ask,
    load(edit("A", 1, [set("a")]), edit("B", 2, [make("z")])),
    ask,
    preview(edit("A", 1, [set("a")]), edit("A", 2, [set("b")])),
    ask,
  ],
  "changes: an object that came and went between two answers": [
    ask,
    load(edit("B", 1, [make("a"), remove("a")])),
    ask,
    preview(edit("A", 1, [make("n"), remove("n")])),
    ask,
  ],
  "changes: a guess that is there again with other changes": [
    load(edit("B", 1, [make("a"), make("b")])),
    ask,
    preview(edit("A", 1, [set("a")]), edit("A", 1, [set("b")])),
    ask,
  ],
  "changes: the same preview twice": [
    load(edit("B", 1, [make("a")])),
    ask,
    preview(edit("A", 1, [set("a")])),
    ask,
    preview(edit("A", 1, [set("a")])),
    ask,
  ],
  "changes: a group that is open, stored, forgotten and refused": [
    load(edit("B", 1, [make("a"), make("b")])),
    ask,
    decide(edit("A", 1, [set("a"), make("g")])),
    ask,
    stored,
    ask,
    decide(edit("A", 2, [set("b")])),
    ask,
    forget,
    ask,
    decide(edit("A", 3, [set("b")])),
    tooLarge,
    ask,
  ],
  "changes: faults while ids are listed": [
    load(edit("B", 1, [make("a"), make("b")])),
    ask,
    preview(edit("A", 1, [set("a")])),
    {
      tag: "load",
      proposals: [edit("B", 2, [set("b")]), edit("B", 3, [set("b", 2)])],
      damage: "cut_short",
      afterOff: 0,
    },
    strange,
    stored,
    ask,
  ],
  "changes: answers that got lost": [
    ask,
    load(edit("B", 1, [make("a")])),
    lost,
    load(edit("B", 2, [make("b")])),
    lost,
    ask,
    ask,
    load(edit("B", 3, [set("b", 2)])),
    ask,
  ],
  "changes: a number that the core gave and the host never got": [
    ask,
    load(edit("B", 1, [make("a")])),
    lost,
    load(edit("B", 2, [make("b")])),
    askAfter(2),
    load(edit("B", 3, [make("c")])),
    ask,
    ask,
  ],
  "changes: a new core whose first answer is lost": [
    load(edit("B", 1, [make("a")])),
    ask,
    load(edit("B", 2, [make("b")])),
    reloaded,
    lost,
    ask,
    ask,
  ],
  "changes: everything on purpose": [
    load(edit("B", 1, [make("a")])),
    ask,
    reloaded,
    askAfter("zero", true),
    load(edit("B", 2, [make("b")])),
    ask,
    load(edit("B", 3, [make("c")])),
    ask,
    everything,
    ask,
  ],
  "changes: the largest number, and numbers that the host never had": [
    load(edit("B", 1, [make("a")])),
    ask,
    ...[7, 2 ** 32, 1, lastNumber].map((after) => askAfter(after, true)),
    everything,
    askAfter(lastNumber - 1),
    load(edit("B", 2, [make("b")])),
    lost,
    ask,
    load(edit("B", 3, [make("c")])),
    ask,
    askAfter(lastNumber - 1),
    load(edit("B", 4, [make("d")])),
    ask,
    ask,
  ],
  "changes: ids that JavaScript sorts in another order": [
    ask,
    load(
      edit(
        "B",
        1,
        ["\uff5e1", "\u{10000}1", "z"].map((id) => make(id)),
      ),
    ),
    ask,
    load(edit("B", 2, ["\uff5e1", "\u{10000}1", "z"].map(remove))),
    ask,
  ],
  "changes: what the confirmed copy knows of a preview": [
    decide(
      edit("A", 1, [make("a")]),
      edit("A", 2, [set("none")]),
      edit("A", 3, [make("b")]),
      edit("B", 1, [make("c")]),
    ),
    stored,
    ask,
    preview(
      edit("A", 1, [make("a")]),
      edit("A", 1, [make("a")]),
      edit("A", 2, [set("none")]),
      edit("A", 3, [make("b")], { digest: 9 }),
      edit("A", 3, [make("b")]),
      edit("A", 4, [make("d")]),
      edit("A", 4, [make("d")]),
      edit("A", 5, [set("none")]),
      edit("A", 5, [set("none")]),
    ),
    ask,
    preview(),
    ask,
    decide(edit("A", 6, [], { oldest: 3 })),
    preview(
      edit("A", 1, [make("a")]),
      edit("A", 6, [], { oldest: 6 }),
      edit("A", 7, [make("e")], { oldest: 7 }),
    ),
    ask,
    preview(edit("A", 3, [make("b")]), edit("A", 6, [])),
    ask,
  ],
  "changes: a guess whose oldest open number forgets the ones after it": [
    ask,
    preview(
      ...[2 ** 32 + 3, 5, 2 ** 32 + 2].map((number) =>
        edit("A", number, [make(`n${number}`)], { digest: 1, oldest: number }),
      ),
    ),
    ask,
  ],
  "changes: an answer that only some cores complete with its first page": [
    ask,
    load(
      ...["a", "b", "c"].map((objectId, at) => {
        const value = valueOf({ case: "text", value: "x".repeat(3000) });
        const fields = [{ name: "x", value }];

        return edit("B", at + 1, [
          { kind: { case: "create", value: { objectId, type: "t", fields } }, seenUpTo: 0 },
        ]);
      }),
    ),
    ...(["interrupted", "other_copy", "other_number_started"] as const).map((turn): Op => ({
      tag: "read",
      copy: "changes",
      turn,
    })),
    ask,
    ask,
  ],
  "changes: a new core in the middle of a preview": [
    load(edit("B", 1, [make("a"), make("b")])),
    ask,
    preview(edit("A", 1, [make("n")])),
    ask,
    load(edit("B", 2, [remove("a")])),
    reloaded,
    ask,
    ask,
  ],
  "changes: a guess that came and went after an answer": [
    ask,
    preview(edit("A", 1, [make("a")]), edit("A", 2, [remove("a")])),
    everything,
    preview(),
    ask,
    load(edit("B", 1, [make("b")])),
    ask,
    preview(edit("A", 1, [remove("b")])),
    ask,
    preview(),
    ask,
    preview(edit("A", 1, [remove("b")])),
    preview(),
    ask,
  ],
  "changes: a server that never asks": [
    decide(edit("A", 1, [make("a"), make("b")])),
    stored,
    decide(edit("A", 2, [remove("a")])),
    stored,
    ask,
    decide(edit("A", 3, [set("b")])),
    stored,
    ask,
  ],
  "changes: as many ids as the core lists, and 1 more": [
    load(edit("B", 1, [make("old")])),
    ask,
    preview(...guess(0, 40_000)),
    preview(...guess(0, 40_000)),
    preview(...guess(40_000, limit)),
    ask,
    preview(),
    preview(...guess(0, 40_000), edit("C", 1, [make("refused"), set("none")])),
    {
      tag: "load",
      proposals: [edit("B", 2, [make("bad")]), edit("B", 3, [set("old")])],
      damage: "cut_short",
      afterOff: 0,
    },
    ask,
    preview(...guess(40_000, limit)),
    load(edit("B", 2, [make("one more")])),
    strange,
    ask,
    load(edit("B", 3, [set("old")])),
    ask,
  ],
  "changes: guesses that are too many only together": [
    ask,
    preview(...guess(0, 40_000)),
    preview(...guess(40_000, 80_000), edit("C", 1, [make("seen")])),
    ask,
    preview(),
    ask,
  ],
  "changes: the longest removed ids, more than one answer holds": [
    load(edit("B", 1, [make("old")])),
    ask,
    preview(...guess(0, 40_000, longId)),
    preview(...guess(40_000, limit - 1, longId), edit("C", 1, [set("old")])),
    ask,
    load(),
    ask,
  ],
};
