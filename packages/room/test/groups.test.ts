import { expect, test } from "vite-plus/test";

import { create, edit, remove } from "../../core/test/words.ts";
import { fitsAlone, inPieces, takeGroup } from "../src/groups.ts";

const small = (index: number) => ({
  proposal: edit(`A${index + 1}/x`, "ann", [remove("none")]),
  bytes: 60,
});

const wide = Object.fromEntries(Array.from({ length: 4000 }, (_, index) => [`f${index}`, 1]));

test("a group has at most 256 edits, in order", () => {
  const waiting = Array.from({ length: 300 }, (_, index) => small(index));

  expect(takeGroup(waiting).map(({ edit: { number } }) => number)).toEqual(
    Array.from({ length: 256 }, (_, index) => index + 1),
  );
  expect(waiting).toHaveLength(44);
  expect(takeGroup(waiting)).toHaveLength(44);
  expect(takeGroup(waiting)).toEqual([]);
});

test("a group has at most 100,000 changes and fields, but always one edit", () => {
  const changes = Array.from({ length: 10 }, (_, index) => create(`o${index}`, wide));

  const waiting = [1, 2, 3].map((number) => ({
    proposal: edit(`A${number}/x`, "ann", changes),
    bytes: 1000,
  }));

  const [first] = waiting;

  expect(takeGroup(waiting)).toHaveLength(2);
  expect(takeGroup(waiting)).toHaveLength(1);
  expect(first && fitsAlone(first.proposal)).toBe(true);
  expect(fitsAlone(edit("A1/x", "ann", [...changes, ...changes, ...changes]))).toBe(false);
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
