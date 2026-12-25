import type { Proposal } from "@sanguine.build/core";
import { encodeClientMessage, itemsInEdit } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { encodeCoreInput } from "../../core/gen/core.ts";
import { create, decide, edit, remove, set, setPoint } from "../../core/test/words.ts";
import { inPieces, takeGroup, type Waiting } from "../src/groups.ts";

const small = (index: number) => ({
  proposal: edit(`A${index + 1}/x`, "ann", [remove("none")]),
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

function arrived(proposal: Proposal): Waiting {
  const { edit: value, oldestOpenEdit } = proposal;
  const message = encodeClientMessage({ oldestOpenEdit, kind: { case: "edit", value } });

  return { proposal, bytes: message.ok ? message.bytes.length : Infinity };
}

const firstGroup = (proposals: ReadonlyArray<Proposal>): Array<Proposal> =>
  takeGroup(proposals.map((each) => arrived(each))).map(({ proposal }) => proposal);

const setting = (number: number, count: number): Proposal =>
  edit(
    `A${number}/x`,
    "ann",
    Array.from({ length: count }, () => setPoint("none", "top", [0, 0])),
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
    number % 2 === 0 ? creating(number) : setting(number, 4000),
  );

  const left = 32_000 - itemsIn(many) - 1;

  expect(
    many.map(({ edit: value }) => itemsInEdit(value)),
    "one item for each moved object, and for each new one and each of its fields",
  ).toEqual(many.map(() => 4000));
  expect(
    [0, 1, 2, 20].map((more) => itemsIn(firstGroup([...many, setting(8, left + more)]))),
  ).toEqual([32_000, 28_007, 28_007, 28_007]);
});

const removing = (number: number, count: number): Proposal =>
  edit(
    `A${number}/x`,
    "ann",
    Array.from({ length: count }, () => remove("none")),
  );

const deletesIn = (group: ReadonlyArray<Proposal>): number =>
  group.reduce((sum, { edit: value }) => sum + value.changes.length, 0);

test("a delete counts 64 items more, because the core writes 63 ancestors and the object", () => {
  const proposals = Array.from({ length: 256 }, (_, index) => removing(index + 1, 62));

  expect(deletesIn(firstGroup(proposals)), "7 edits of 1 + 62 * 65 items").toBe(7 * 62);
  expect(deletesIn(firstGroup([removing(1, 4076), removing(2, 1)])), "alone").toBe(4076);
});

const mib = 1024 * 1024;

function packedBytes(proposals: ReadonlyArray<Proposal>): number {
  const input = encodeCoreInput({ kind: decide(...proposals) });

  return input.ok ? input.bytes.length : Infinity;
}

test("a group has at most 8 MiB, also when the names of its authors are as long as they can be", () => {
  const text = "t".repeat(65_536);
  const agent = `${"a".repeat(64)} ${Number.MAX_SAFE_INTEGER}/${"p".repeat(64)}`;
  const usual = 18_000;

  const proposalsWith = (length: number): Array<Proposal> =>
    Array.from({ length: 100 }, (_, index) =>
      edit(`A${index + 1}/x`, agent, [
        set("none", "a", text),
        set("none", "b", "t".repeat(index === 0 ? length : usual)),
      ]),
    );

  const full = usual + 8 * mib - packedBytes(proposalsWith(usual));

  expect(packedBytes(proposalsWith(full)), "full").toBe(8 * mib);

  const later = Array.from({ length: 9 }, (_, index) =>
    edit(`A${index + 101}/x`, "ann", [set("none", "a", text)]),
  );

  const bytes = packedBytes(firstGroup([...proposalsWith(full + 1), ...later]));

  expect(Math.max(0, bytes - 8 * mib), "bytes above 8 MiB").toBe(0);
  expect(bytes, "and hardly less").toBeGreaterThan(7.8 * mib);
});

test("an edit that is larger than a whole group goes alone", () => {
  const large = { ...small(1), bytes: Infinity };
  const waiting = [small(0), large, small(2)];

  expect(
    [1, 2, 3].map(() => takeGroup(waiting).map(({ proposal }) => proposal.edit.number)),
  ).toEqual([[1], [2], [3]]);
});
