import { maxBytes, maxItems, type Proposal } from "@sanguine.build/core";
import { encodeClientMessage, itemsInEdit } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { encodeCoreInput } from "../../core/gen/core.ts";
import { create, decide, edit, remove, set } from "../../core/test/words.ts";
import { inPieces, takeGroup, type Waiting } from "../src/groups.ts";

const small = (index: number) => ({
  proposal: edit(`A${index + 1}/x`, "ann", [remove("none")]),
  bytes: 60,
});

const wide = Object.fromEntries(Array.from({ length: 1015 }, (_, index) => [`f${index}`, 1]));

test("a group has at most 256 edits, in order", () => {
  const waiting = Array.from({ length: 300 }, (_, index) => small(index));

  expect(takeGroup(waiting).map(({ proposal: { edit } }) => edit.number)).toEqual(
    Array.from({ length: 256 }, (_, index) => index + 1),
  );
  expect(waiting).toHaveLength(44);
  expect(takeGroup(waiting)).toHaveLength(44);
  expect(takeGroup(waiting)).toEqual([]);
});

test("a group has at most 100,000 items, but always one edit", () => {
  const changes = Array.from({ length: 4 }, (_, index) => create(`o${index}`, wide));

  const waiting = Array.from({ length: 30 }, (_, index) => ({
    proposal: edit(`A${index + 1}/x`, "ann", changes),
    bytes: 1000,
  }));

  expect(takeGroup(waiting)).toHaveLength(24);
  expect(takeGroup(waiting)).toHaveLength(6);
});

test("a group fits in one message for the core", () => {
  const waiting = Array.from({ length: 40 }, (_, index) => ({
    ...small(index),
    bytes: 1024 * 1024,
  }));

  expect(takeGroup(waiting)).toHaveLength(31);
  expect(takeGroup(waiting)).toHaveLength(9);
});

const about = (entries: Array<Uint8Array>) =>
  [...inPieces(5, entries)].map((piece) => [piece.after, piece.entries.length]);

test("entries are cut into messages without a gap", () => {
  const large = Array.from({ length: 9 }, () => new Uint8Array(1024 * 1024));
  const many = Array.from({ length: 10_001 }, () => new Uint8Array(1));

  expect(about(large)).toEqual([
    [5, 4],
    [9, 4],
    [13, 1],
  ]);
  expect(about(many)).toEqual([
    [5, 10_000],
    [10_005, 1],
  ]);
  expect(about([new Uint8Array(8 * 1024 * 1024), new Uint8Array(1)])).toEqual([
    [5, 1],
    [6, 1],
  ]);
  expect(about([])).toEqual([]);
});

function arrived(proposal: Proposal): Waiting {
  const { edit: value, oldestOpenEdit } = proposal;
  const message = encodeClientMessage({ oldestOpenEdit, kind: { case: "edit", value } });

  return { proposal, bytes: message.ok ? message.bytes.length : Infinity };
}

function sizeOf(proposals: ReadonlyArray<Proposal>): { bytes: number; words: string } {
  const input = encodeCoreInput({ kind: decide(...proposals) });

  return input.ok
    ? { bytes: input.bytes.length, words: "it fits" }
    : { bytes: Infinity, words: `the core cannot take it: ${input.refusal.reason}` };
}

function firstGroup(proposals: ReadonlyArray<Proposal>): string {
  const group = takeGroup(proposals.map((each) => arrived(each))).map(({ proposal }) => proposal);
  const isInOrder = group.length > 0 && group.every((each, index) => each === proposals[index]);

  return `${isInOrder ? "the first edits" : "other edits"}: ${sizeOf(group).words}`;
}

const removing = (number: number, count: number): Proposal =>
  edit(
    `A${number}/x`,
    "ann",
    Array.from({ length: count }, () => remove("none")),
  );

test("a group never has more items than the core can take", () => {
  const many = Array.from({ length: 24 }, (_, index) => removing(index + 1, 4000));
  const taken = many.reduce((sum, { edit: { changes } }) => sum + 1 + changes.length, 0);
  const left = maxItems.coreInput - taken - 1;

  expect(itemsInEdit(removing(1, 4000).edit), "one item for each removed object").toBe(4000);
  expect([0, 1, 2].map((more) => firstGroup([...many, removing(25, left + more)]))).toEqual([
    "the first edits: it fits",
    "the first edits: it fits",
    "the first edits: it fits",
  ]);
});

test("a group fits also when the names of its authors are as long as they can be", () => {
  const count = 100;
  const usual = 16_900;
  const text = "t".repeat(65_536);

  const proposalsWith = (length: number): Array<Proposal> =>
    Array.from({ length: count }, (_, index) =>
      edit(`A${index + 1}/x`, "a".repeat(128), [
        ...["a", "b", "c", "d"].map((name) => set("none", name, text)),
        set("none", "e", "t".repeat(56_000)),
        set("none", "f", "t".repeat(index === 0 ? length : usual)),
      ]),
    );

  const left = maxBytes.coreInput - sizeOf(proposalsWith(usual)).bytes;

  expect(sizeOf(proposalsWith(usual + left)).bytes, "full").toBe(maxBytes.coreInput);
  expect(firstGroup(proposalsWith(usual + left + 1))).toBe("the first edits: it fits");
});
