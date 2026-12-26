import { decodeEntry } from "@sanguine.build/proto/v1";

import { explainFormat } from "./format.ts";
import { Broken } from "./sending.ts";

/** For each person, the position of the last entry that ended their passes. */
export type Ends = ReadonlyMap<string, number>;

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
): Promise<Ends> {
  const ends = new Map<string, number>();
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
        ends.set(kind.value.personId, position);
      }
    }

    if (position >= page.head) {
      return ends;
    }

    page = await next(position);

    if (page.entries.length === 0) {
      throw new Broken(`the log of "${canvas}" ends before ${page.head}`);
    }
  }
}
