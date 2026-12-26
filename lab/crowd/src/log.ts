import { createHash } from "node:crypto";

import { decodeEntry, type Point, type StoredChange } from "@sanguine.build/proto/v1";

/** What the log says about one edit of the crowd. */
export type Stored = {
  readonly mark: number;
  readonly position: number;
  readonly ids: ReadonlyArray<string>;
};

export type ReadLog = {
  readonly stored: ReadonlyArray<Stored>;
  /** What the canvas must look like after the entry `last` and after each one that follows. */
  readonly pictures: ReadonlyArray<string>;
  /** One for each entry, in order. */
  readonly prints: ReadonlyArray<string>;
};

const print = (text: string | Uint8Array): string =>
  createHash("sha256").update(text).digest("base64url").slice(0, 16);

export const pictureOf = (cards: Iterable<readonly [id: string, x: number, y: number]>): string =>
  print(
    [...cards]
      .map((card) => card.join(" "))
      .toSorted()
      .join("\n"),
  );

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

/** Plays the log from the first entry on, without a core, so it cannot repeat a mistake of one. */
export function readLog(entries: ReadonlyArray<Uint8Array>, last: number): ReadLog {
  const cards = new Map<string, Point>();
  const stored: Array<Stored> = [];
  const pictures: Array<string> = [];
  const draw = () => pictureOf([...cards].map(([id, { x, y }]) => [id, x, y]));

  for (const [at, bytes] of entries.entries()) {
    const entry = decodeEntry(bytes);

    if (!entry.ok) {
      throw new Error(`nobody can read entry ${at + 1}`);
    }

    const { kind } = entry.value;

    const marks = new Map<number, Array<string>>();

    for (const change of kind.case === "edit" ? kind.value.changes : []) {
      const place = placeOf(change);

      if (place !== undefined) {
        cards.set(place.id, place.point);

        if (!place.isNew) {
          marks.set(place.point.x, [...(marks.get(place.point.x) ?? []), place.id]);
        }
      }
    }

    for (const [mark, ids] of marks) {
      stored.push({ mark, position: at + 1, ids });
    }

    if (at + 1 >= last) {
      pictures.push(draw());
    }
  }

  return {
    stored,
    pictures,
    prints: entries.map(print),
  };
}
