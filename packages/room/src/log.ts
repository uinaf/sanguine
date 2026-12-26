import type { Edit, SnapshotPart } from "@sanguine.build/proto/v1";
import { settledIn } from "@sanguine.build/core";

type Named = Pick<Edit, "clientId" | "number" | "digest">;

type Place = { readonly position: number; readonly digest: string };

/** By client and number, the saved edits that a snapshot names. */
export type SavedEdits = Map<string, Map<number, Place>>;

export type Log = {
  /** The room has every entry after this position. The others are in the journal. */
  readonly base: number;
  readonly head: () => number;
  /** Nothing up to `base`, and nothing after the end. */
  readonly at: (position: number) => Uint8Array | undefined;
  /** What the room has of the entries after this position. */
  readonly after: (position: number) => ReadonlyArray<Uint8Array>;
  readonly push: (entries: ReadonlyArray<Uint8Array>) => void;
  /** Whether the log has this edit at this position. */
  readonly has: (position: number, edit: Named) => boolean;
  /** The edit that the log has under this number. A snapshot leaves out what its client has settled. */
  readonly find: (edit: Named) => Place | undefined;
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

export function newLog(base = 0, saved: SavedEdits = new Map()): Log {
  const entries: Array<Uint8Array> = [];

  const inSnapshot = ({ clientId, number }: Named): Place | undefined =>
    saved.get(clientId)?.get(number);

  const at: Log["at"] = (position) => (position > base ? entries[position - base - 1] : undefined);

  return {
    ...{ base, at },
    head: () => base + entries.length,
    after: (position) => entries.slice(Math.max(0, position - base)),
    push: (more) => {
      for (const entry of more) {
        entries.push(entry);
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
  };
}
