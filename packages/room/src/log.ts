import type { Edit, SnapshotPart } from "@sanguine.build/proto/v1";
import { settledIn } from "@sanguine.build/core";

import { eachEntryBytes, usualMemory } from "./budget.ts";

type Named = Pick<Edit, "clientId" | "number" | "digest">;

type Place = { readonly position: number; readonly digest: string };

/** By client and number, the saved edits that a snapshot names. */
export type SavedEdits = Map<string, Map<number, Place>>;

export type Log = {
  readonly openedAt: number;
  /**
   * The room has every entry after this position. The others are in the journal. It moves forward when
   * the entries need more than their bytes, and never past what the last `push` brought.
   */
  readonly base: () => number;
  readonly head: () => number;
  /** Nothing up to `base`, and nothing after the end. */
  readonly at: (position: number) => Uint8Array | undefined;
  /**
   * The bytes of the entries after this position, from where the room opened. For one that it no longer
   * has, this can be more by a quarter of what it keeps.
   */
  readonly bytesAfter: (position: number) => number;
  /** Nobody asks for the bytes after an older position any more. A sum from there would be too large. */
  readonly countFrom: (position: number) => void;
  readonly push: (entries: ReadonlyArray<Uint8Array>) => void;
  /** For an edit that this room stored just now. For an older one, `look` asks the journal first. */
  readonly has: (position: number, edit: Named) => boolean;
  /** The edit that the log has under this number. A snapshot leaves out what its client has settled. */
  readonly find: (edit: Named) => Place | undefined;
  /** Whether the log or its snapshot has an entry of this client with this number. */
  readonly hasNumber: (clientId: string, number: number) => boolean;
};

const placeOf = (entry: Uint8Array | undefined, position: number, edit: Named) => {
  const saved = entry === undefined ? undefined : settledIn(entry);

  return saved?.clientId === edit.clientId && saved.number === edit.number
    ? { position, digest: saved.digest.join() }
    : undefined;
};

export function addSaved(saved: SavedEdits, { clients }: SnapshotPart): void {
  for (const { clientId, saved: numbers } of clients) {
    const places = saved.get(clientId) ?? new Map<number, Place>();

    for (const { number, position, digest } of numbers) {
      places.set(number, { position, digest: digest.join() });
    }

    saved.set(clientId, places);
  }
}

const sum = (entries: ReadonlyArray<Uint8Array>): number =>
  entries.reduce((bytes, { length }) => bytes + length, 0);

export function newLog(
  openedAt = 0,
  saved: SavedEdits = new Map(),
  keptBytes = usualMemory.keptLogBytes,
): Log {
  const entries: Array<Uint8Array> = [];
  let dropped = [{ base: openedAt, bytes: 0 }];
  let base = openedAt;
  let kept = 0;

  const inSnapshot = ({ clientId, number }: Named): Place | undefined =>
    saved.get(clientId)?.get(number);

  const at: Log["at"] = (position) => (position > base ? entries[position - base - 1] : undefined);

  function dropOldest(): void {
    if (kept <= keptBytes) {
      return;
    }

    let count = 0;
    let bytes = dropped.at(-1)?.bytes ?? 0;

    for (const { length } of entries) {
      if (kept <= (keptBytes * 3) / 4) {
        break;
      }

      count += 1;
      bytes += length;
      kept -= length + eachEntryBytes;
    }

    entries.splice(0, count);
    base += count;
    dropped.push({ base, bytes });
  }

  return {
    ...{ openedAt, at },
    base: () => base,
    head: () => base + entries.length,
    bytesAfter: (position) => {
      if (position >= base) {
        return sum(entries.slice(position - base));
      }

      const before = dropped.findLast((each) => each.base <= position)?.bytes ?? 0;

      return (dropped.at(-1)?.bytes ?? 0) - before + sum(entries);
    },
    countFrom: (position) => {
      dropped = dropped.slice(
        Math.max(
          0,
          dropped.findLastIndex((each) => each.base <= position),
        ),
      );
    },
    push: (more) => {
      if (more.length > 0) {
        dropOldest();
      }

      for (const entry of more) {
        entries.push(entry);
        kept += entry.length + eachEntryBytes;
      }
    },
    has: (position, edit) => {
      const place = position > base ? placeOf(at(position), position, edit) : inSnapshot(edit);

      return place?.position === position && place.digest === edit.digest.join();
    },
    find: (edit) => {
      const old = inSnapshot(edit);

      if (old !== undefined) {
        return old;
      }

      for (const [index, entry] of entries.entries()) {
        const place = placeOf(entry, base + index + 1, edit);

        if (place !== undefined) {
          return place;
        }
      }

      return undefined;
    },
    hasNumber: (clientId, number) => {
      if (saved.get(clientId)?.has(number) === true) {
        return true;
      }

      return entries.some((entry) => {
        const saved = settledIn(entry);

        return saved?.clientId === clientId && saved.number === number;
      });
    },
  };
}
