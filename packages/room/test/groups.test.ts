import { named } from "./harness.ts";
import type { Proposal } from "@sanguine.build/core";
import { encodeClientMessage, itemsInEdit } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { encodeCoreInput } from "../../core/gen/core.ts";
import { asks, create, decide, edit, endRun, remove, set, undoRun } from "../../core/test/words.ts";
import { inPieces, takeGroup, type Waiting } from "../src/groups.ts";

const withName = (asked: Proposal): Proposal => ({ ...asked, edit: named(asked.edit) });

const small = (index: number) => ({
  proposal: withName(edit(`A${index + 1}/x`, "ann", [remove("none")])),
  bytes: 60,
});

test("a group has at most 256 edits, in order", () => {
  const waiting = Array.from({ length: 300 }, (_, index) => small(index));

  expect(takeGroup(waiting).map(({ proposal: { edit } }) => edit.number)).toEqual(
    Array.from({ length: 256 }, (_, index) => index + 1),
  );
  expect(waiting).toHaveLength(44);
  expect(takeGroup(waiting)).toHaveLength(44);
  expect(takeGroup(waiting)).toEqual([]);
});

const about = (entries: Array<Uint8Array>) =>
  [...inPieces(5, entries)].map((piece) => [piece.after, piece.entries.length]);

test("entries are cut into messages without a gap", () => {
  const large = Array.from({ length: 9 }, () => new Uint8Array(16 * 1024));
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

test("journal page boundaries do not split a replay message", () => {
  const entries = Array.from({ length: 70 }, () => new Uint8Array(15 * 1024));
  const replay = { bytes: 0, more: true };
  const first = [...inPieces(0, entries.slice(0, 63), replay)];
  const loaded = first.reduce((sum, piece) => sum + piece.entries.length, 0);
  expect(loaded).toBe(60);

  replay.more = false;
  const rest = [...inPieces(loaded, entries.slice(loaded), replay)];
  expect(rest.map(({ after, entries: piece }) => [after, piece.length])).toEqual([
    [60, 4],
    [64, 4],
    [68, 1],
    [69, 1],
  ]);
});

function arrived(proposal: Proposal): Waiting {
  const { edit: value, oldestOpenEdit } = proposal;
  const message = encodeClientMessage({ oldestOpenEdit, kind: { case: "edit", value } });

  return { proposal, bytes: message.ok ? message.bytes.length : Infinity };
}

const firstGroup = (proposals: ReadonlyArray<Proposal>): Array<Proposal> =>
  takeGroup(proposals.map((each) => arrived(withName(each)))).map(({ proposal }) => proposal);

const removing = (number: number, count: number): Proposal =>
  edit(
    `A${number}/x`,
    "ann",
    Array.from({ length: count }, () => remove("none")),
  );

const fields = Object.fromEntries(Array.from({ length: 999 }, (_, index) => [`f${index}`, 1]));

const creating = (number: number): Proposal =>
  edit(
    `A${number}/x`,
    "ann",
    ["one", "two", "three", "four"].map((id) => create(id, fields)),
  );

const itemsIn = (group: ReadonlyArray<Proposal>): number =>
  group.reduce((sum, { edit: value }) => sum + 1 + itemsInEdit(value), 0);

test("a group has at most 32,000 items: its edits and what is in them", () => {
  const many = [1, 2, 3, 4, 5, 6, 7].map((number) =>
    number % 2 === 0 ? creating(number) : removing(number, 4000),
  );

  const left = 32_000 - itemsIn(many) - 1;

  expect(
    many.map(({ edit: value }) => itemsInEdit(value)),
    "one item for each removed object, and for each new one and each of its fields",
  ).toEqual(many.map(() => 4000));
  expect(
    [0, 1, 2, 20].map((more) => itemsIn(firstGroup([...many, removing(8, left + more)]))),
  ).toEqual([32_000, 28_007, 28_007, 28_007]);
});

test("a group has at most three undos, because each one can make the largest entry", () => {
  const undos = Array.from({ length: 5 }, (_, at) => asks(`A${at + 1}/x`, "ann", undoRun(1)));
  const ends = Array.from({ length: 300 }, (_, at) => asks(`A${at + 1}/x`, "ann", endRun(1)));

  expect(firstGroup(undos)).toHaveLength(3);
  expect(firstGroup(ends)).toHaveLength(256);
});

const mib = 1024 * 1024;

function packedBytes(proposals: ReadonlyArray<Proposal>): number {
  const input = encodeCoreInput({ kind: decide(...proposals) });

  return input.ok ? input.bytes.length : Infinity;
}

test("a group has at most 2 MiB, also when the names of its authors are as long as they can be", () => {
  const text = "t".repeat(65_536);
  const agent = `${"a".repeat(64)} ${Number.MAX_SAFE_INTEGER}/${"p".repeat(64)}`;
  const usual = 17_800;

  const proposalsWith = (length: number): Array<Proposal> =>
    Array.from({ length: 25 }, (_, index) =>
      withName(
        edit(`A${index + 1}/x`, agent, [
          set("none", "a", text),
          set("none", "b", "t".repeat(index === 0 ? length : usual)),
        ]),
      ),
    );

  const full = usual + 2 * mib - packedBytes(proposalsWith(usual));

  expect(packedBytes(proposalsWith(full)), "full").toBe(2 * mib);

  const later = Array.from({ length: 9 }, (_, index) =>
    edit(`A${index + 26}/x`, "ann", [set("none", "a", text)]),
  );

  const bytes = packedBytes(firstGroup([...proposalsWith(full + 1), ...later]));

  expect(Math.max(0, bytes - 2 * mib), "bytes above 2 MiB").toBe(0);
  expect(bytes, "and hardly less").toBeGreaterThan(1.9 * mib);
});

test("an edit that is larger than a whole group goes alone", () => {
  const large = { ...small(1), bytes: Infinity };
  const waiting = [small(0), large, small(2)];

  expect(
    [1, 2, 3].map(() => takeGroup(waiting).map(({ proposal }) => proposal.edit.number)),
  ).toEqual([[1], [2], [3]]);
});
