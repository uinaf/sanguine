import { findObject, viewObjects } from "./document.ts";
import type { Document } from "./document.ts";
import { decodeEntry, lastNumber, maxCount } from "./messages.ts";
import type { Entry, StoredChange } from "./messages.ts";
import { byBytes } from "./values.ts";
import type { Part } from "./pages.ts";

/** What the core remembers for `changes`. Section 2 of SPEC.md. */
export interface Watched {
  /** Of the last complete answer. */
  readonly number: number | null;
  readonly listed: ReadonlySet<string>;
  /** The ids of the open preview. They stay without a number too. */
  readonly previewed: ReadonlySet<string>;
}

const none: ReadonlySet<string> = new Set();

export const newWatched: Watched = { number: null, listed: none, previewed: none };

/** Every input without a fault ends the preview before it, except `read` and `changes`. */
export const listIds = (
  { number, listed, previewed: ended }: Watched,
  ids: ReadonlyArray<string>,
  previewed: ReadonlySet<string> = none,
): Watched => {
  if (number === null) {
    return { ...newWatched, previewed };
  }

  const all = new Set([...listed, ...ended, ...ids, ...previewed]);

  return all.size > maxCount.listedIds
    ? { ...newWatched, previewed }
    : { number, listed: all, previewed };
};

export const answered = (watched: Watched, number: number): Watched => ({
  ...watched,
  number,
  listed: none,
});

/** The object of each stored change, and each object that an undo has changed. */
export const idsOf = ({ kind }: Pick<Entry, "kind">): ReadonlyArray<string> => {
  if (kind.case === "undo") {
    const { objects, returned } = kind.value;

    const changed = objects.filter(
      ({ back, place, point, removed }) =>
        removed || back.length > 0 || place !== undefined || point !== undefined,
    );

    return [...changed.map(({ objectId }) => objectId), ...returned.map(({ object }) => object.id)];
  }

  return kind.case === "edit" ? kind.value.changes.flatMap(idOf) : [];
};

const idOf = ({ kind }: StoredChange): ReadonlyArray<string> => {
  if (kind.case === "unknown") {
    return [];
  }

  return [kind.case === "deleted" ? kind.value.object.id : kind.value.objectId];
};

export const idsIn = (entries: ReadonlyArray<Uint8Array>): ReadonlyArray<string> =>
  entries.flatMap((bytes) => {
    const entry = decodeEntry(bytes);

    if (!entry.ok) {
      throw new Error(`an entry that was applied cannot be read: ${entry.refusal.reason}`);
    }

    return idsOf(entry.value);
  });

export interface Answered {
  readonly number: number;
  readonly whole: boolean;
  readonly parts: ReadonlyArray<Part>;
}

export const answerAfter = (after: number, watched: Watched, shown: Document): Answered => {
  const number = after === lastNumber ? 1 : after + 1;

  if (after !== watched.number) {
    const parts = viewObjects(shown).map((object) => ({ tag: "object", object }) as const);

    return { number, whole: true, parts };
  }

  const parts = [...watched.listed].toSorted(byBytes).map((id): Part => {
    const object = findObject(shown, id);

    return object ? { tag: "object", object } : { tag: "deleted", id };
  });

  return {
    number,
    whole: false,
    parts: [
      ...parts.filter(({ tag }) => tag === "object"),
      ...parts.filter(({ tag }) => tag === "deleted"),
    ],
  };
};
