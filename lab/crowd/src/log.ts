import { createHash } from "node:crypto";

import { decodeEntry, type Point, type StoredChange } from "@sanguine.build/proto/v1";

import { workIsOver } from "./board.ts";
import type { Planned } from "./edits.ts";

/** What the log says about one edit of the crowd. */
export type Move = { readonly id: string; readonly x: number; readonly y: number };

export type Stored = {
  readonly mark: number;
  readonly position: number;
  readonly moves: ReadonlyArray<Move>;
};

export type ReadLog = {
  readonly stored: ReadonlyArray<Stored>;
  /** What the canvas must look like after each entry, by position. 0 is the canvas before the first. */
  readonly pictures: ReadonlyArray<string>;
  /** When the server says that it saved each entry, by position. 0 has none. */
  readonly savedAt: ReadonlyArray<number>;
  /** The entry in which the sign says that the work is over. */
  readonly last: number;
  /** One for each entry, in order. */
  readonly prints: ReadonlyArray<string>;
};

const print = (text: string | Uint8Array): string =>
  createHash("sha256").update(text).digest("base64url").slice(0, 16);

const partOf = (id: string, x: number, y: number): bigint =>
  createHash("sha256").update(`${id} ${x} ${y}`).digest().readBigUInt64LE();

const nameOf = (sum: bigint): string => BigInt.asUintN(64, sum).toString(36);

/** A sum, so the log can follow it from entry to entry. */
export const pictureOf = (cards: Iterable<readonly [id: string, x: number, y: number]>): string =>
  nameOf([...cards].reduce((sum, card) => sum + partOf(...card), 0n));

function placeOf({ kind }: StoredChange): { id: string; point: Point; isNew: boolean } | undefined {
  switch (kind.case) {
    case "created":
      return kind.value.type === "card"
        ? { id: kind.value.objectId, point: kind.value.point, isNew: true }
        : undefined;
    case "pointSet":
    case "moved":
      return { id: kind.value.objectId, point: kind.value.point, isNew: false };
    default:
      return undefined;
  }
}

function saysOver({ kind }: StoredChange): boolean {
  const value = kind.case === "fieldSet" ? kind.value.field.value.kind : undefined;

  return value !== undefined && "value" in value && value.value === workIsOver;
}

/**
 * Whether the log holds exactly the edit of the plan: the same cards, each once, at the mark of the edit
 * and at its planned y.
 */
export function matchesPlan(
  { mark, moves }: Stored,
  wanted: Planned | undefined,
  ids: ReadonlyArray<string>,
): boolean {
  if (wanted === undefined) {
    return false;
  }

  const expected = new Set(
    wanted.cards.flatMap((card) => {
      const id = ids[card];

      return id === undefined ? [] : [id];
    }),
  );

  const named = new Set(moves.map(({ id }) => id));

  return (
    expected.size === wanted.cards.length &&
    moves.length === expected.size &&
    named.size === moves.length &&
    moves.every(({ id, x, y }) => x === mark && y === wanted.y && expected.has(id))
  );
}

/** The first entry at which two lists differ, 1 for the first. 0 when they are the same. */
export function differsAt(one: ReadonlyArray<string>, other: ReadonlyArray<string>): number {
  const shortest = Math.min(one.length, other.length);

  for (let at = 0; at < shortest; at += 1) {
    if (one[at] !== other[at]) {
      return at + 1;
    }
  }

  return 0;
}

/** Plays the log from the first entry on, without a core, so it cannot repeat a mistake of one. */
export function readLog(entries: ReadonlyArray<Uint8Array>): ReadLog {
  const cards = new Map<string, Point>();
  const stored: Array<Stored> = [];
  const pictures: Array<string> = [nameOf(0n)];
  const savedAt: Array<number> = [0];
  let sum = 0n;
  let last = 0;

  for (const [at, bytes] of entries.entries()) {
    const entry = decodeEntry(bytes);

    if (!entry.ok) {
      throw new Error(`nobody can read entry ${at + 1}`);
    }

    const { kind } = entry.value;

    const marks = new Map<number, Array<Move>>();

    for (const change of kind.case === "edit" ? kind.value.changes : []) {
      const place = placeOf(change);

      if (saysOver(change)) {
        last = at + 1;
      }

      if (place !== undefined) {
        const before = cards.get(place.id);

        sum += partOf(place.id, place.point.x, place.point.y);
        sum -= before === undefined ? 0n : partOf(place.id, before.x, before.y);
        cards.set(place.id, place.point);

        if (!place.isNew) {
          marks.set(place.point.x, [
            ...(marks.get(place.point.x) ?? []),
            { id: place.id, x: place.point.x, y: place.point.y },
          ]);
        }
      }
    }

    for (const [mark, moves] of marks) {
      stored.push({ mark, position: at + 1, moves });
    }

    pictures.push(nameOf(sum));
    savedAt.push(entry.value.savedAt);
  }

  return {
    stored,
    ...{ pictures, savedAt, last },
    prints: entries.map(print),
  };
}
