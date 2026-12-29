import type { Journal, Owner } from "@sanguine.build/journal";
import { type AccessEnded, decodeEntry, encodeEntry } from "@sanguine.build/proto/v1";

import { explainFormat, format } from "./format.ts";
import { Broken } from "./sending.ts";

/** For each person, the position of the last entry that ended their passes. */
export type Ends = Map<string, number>;

/** The caller owns this id and reuses it until it hears stored. */
export type EndAccess = Pick<AccessEnded, "personId" | "endsRuns" | "by" | "requestId">;
export type EndResult =
  | { readonly tag: "stored"; readonly position: number; readonly history: string }
  | { readonly tag: "not_yet" | "out_here_only" };

export function checkedEnd({ personId, endsRuns, by, requestId }: EndAccess): EndAccess {
  const value = { personId, endsRuns, by, requestId: new Uint8Array(requestId) };
  const encoded = encodeEntry({
    format,
    savedAt: 1,
    writers: [],
    kind: { case: "accessEnded", value },
  });

  if (!(requestId instanceof Uint8Array) || !encoded.ok || typeof endsRuns !== "boolean") {
    throw new RangeError("an end of access needs a person, a 16-byte request id and whether runs end");
  }

  return value;
}

export function sameEnd(one: EndAccess, other: EndAccess): boolean {
  return (
    one.personId === other.personId &&
    one.endsRuns === other.endsRuns &&
    one.by === other.by &&
    one.requestId.join() === other.requestId.join()
  );
}

/** Only retained entries prove a retry. A snapshot cannot identify the request (S16). */
export async function findEnd(
  journal: Journal,
  owner: Owner,
  head: number,
  request: EndAccess,
  stopped: AbortSignal,
): Promise<number | undefined> {
  const place = { ...owner, log: "" };
  const found = await journal.find(place, []);

  if (found.tag !== "found" || found.head !== head) {
    throw new Broken("the canvas changed while looking for an end of access");
  }

  for (let after = found.start - 1; after < head; ) {
    stopped.throwIfAborted();
    const page = await journal.read(place, after);

    if (page.tag !== "entries" || page.head !== head || page.entries.length === 0) {
      throw new Broken("the retained log changed while looking for an end of access");
    }

    for (const { position, entry } of page.entries) {
      const read = decodeEntry(entry);

      if (position !== after + 1 || !read.ok) {
        throw new Broken("cannot check the request id of an end of access");
      }

      const { kind } = read.value;

      if (kind.case === "accessEnded" && kind.value.requestId.join() === request.requestId.join()) {
        if (!sameEnd(kind.value, request)) {
          throw new Broken("another end of access already has this request id");
        }

        return position;
      }

      after = position;
    }
  }

  return undefined;
}

export function noteEnds(ends: Ends, removals: Ends, after: number, entries: ReadonlyArray<Uint8Array>): void {
  for (const [index, bytes] of entries.entries()) {
    const entry = decodeEntry(bytes);
    if (entry.ok && entry.value.kind.case === "accessEnded") {
      noteEnd(ends, removals, after + index + 1, entry.value.kind.value);
    }
  }
}

export function noteEnd(
  ends: Ends,
  removals: Ends,
  position: number,
  { personId, endsRuns }: EndAccess,
): void {
  ends.set(personId, position);
  if (endsRuns) {
    removals.set(personId, position);
  }
}

type Page = { readonly entries: ReadonlyArray<Uint8Array>; readonly head: number };

/**
 * Finds who was removed after an entry that stops the core, because the core does not know it then (R4).
 * `first` begins with that entry, which could be a removal itself. When nobody can read one of these
 * entries, it fails, and nobody comes in.
 */
export async function readEnds(
  canvas: string,
  after: number,
  first: Page,
  next: (after: number) => Promise<Page>,
  ends: Ends,
  removals: Ends,
): Promise<void> {
  let page = first;

  for (let position = after; ;) {
    const problem = explainFormat(page.entries);

    if (problem !== null) {
      throw new Broken(problem);
    }

    for (const bytes of page.entries) {
      const entry = decodeEntry(bytes);

      position += 1;

      if (!entry.ok || entry.value.kind.case === "unknown") {
        throw new Broken(
          `nobody can read entry ${position} of "${canvas}", so nobody knows who was removed there, and the canvas stays closed`,
        );
      }

      const { kind } = entry.value;

      if (kind.case === "accessEnded") {
        noteEnd(ends, removals, position, kind.value);
      }
    }

    if (position >= page.head) {
      return;
    }

    page = await next(position);

    if (page.entries.length === 0) {
      throw new Broken(`the log of "${canvas}" ends before ${page.head}`);
    }
  }
}
