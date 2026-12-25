import { encodeEditContent } from "@sanguine.build/proto/v1";

import { unsaved as limits } from "./budget.ts";
import type { Item, Work } from "./client.ts";

const known = new WeakMap<Work["changes"], number>();

export function weigh({ changes }: Work): number {
  const before = known.get(changes);

  if (before !== undefined) {
    return before;
  }

  const content = encodeEditContent({ changes });
  const bytes = content.ok ? content.bytes.length : limits.bytes;

  known.set(changes, bytes);

  return bytes;
}

const sum = (sizes: ReadonlyArray<number>): number =>
  sizes.reduce((bytes, each) => bytes + each, 0);

/** The bytes of each piece of work that is not saved. */
export const sizesIn = (list: ReadonlyArray<Item>): Array<number> =>
  list.flatMap(({ state, work }) => (state === "saved" ? [] : [weigh(work)]));

/** Whether a page that holds these sizes can take more. A page that holds nothing takes any. */
export const hasRoomFor = (held: ReadonlyArray<number>, more: ReadonlyArray<number>): boolean =>
  held.length === 0 ||
  (held.length + more.length <= limits.edits && sum(held) + sum(more) <= limits.bytes);

export const isFull = (held: ReadonlyArray<number>): boolean =>
  held.length >= limits.edits || sum(held) >= limits.bytes;
