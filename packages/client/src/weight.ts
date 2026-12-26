import { largestName } from "@sanguine.build/core/inside";
import { encodeEditContent } from "@sanguine.build/proto/v1";

import { unsaved as limits } from "./budget.ts";
import type { Item, Work } from "./client.ts";

type Changes = Extract<Work, { kind: "changes" }>;

const known = new WeakMap<Changes["changes"], number>();

export function weigh({ changes, run = 0, countsIn = "" }: Changes): number {
  const before = known.get(changes);

  if (before !== undefined) {
    return before;
  }

  const content = encodeEditContent({ changes, run, countsIn, ...largestName });
  const bytes = content.ok ? content.bytes.length : limits.bytes;

  known.set(changes, bytes);

  return bytes;
}

const sum = (sizes: ReadonlyArray<number>): number =>
  sizes.reduce((bytes, each) => bytes + each, 0);

/**
 * The bytes of each edit that is not saved. The start and the end of a run never count, so a full list
 * does not stop them.
 */
export const sizesIn = (list: ReadonlyArray<Item>): Array<number> =>
  list.flatMap(({ state, work }) =>
    state === "saved" || work.kind !== "changes" ? [] : [weigh(work)],
  );

/** Whether a page that holds these sizes can take more. A page that holds nothing takes any. */
export const hasRoomFor = (held: ReadonlyArray<number>, more: ReadonlyArray<number>): boolean =>
  held.length === 0 ||
  (held.length + more.length <= limits.edits && sum(held) + sum(more) <= limits.bytes);

export const isFull = (held: ReadonlyArray<number>): boolean =>
  held.length >= limits.edits || sum(held) >= limits.bytes;
