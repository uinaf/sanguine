import type { Proposal } from "@sanguine.build/core";
import { type Edit, itemsInEdit, maxItems } from "@sanguine.build/proto/v1";

import { idOf } from "./look.ts";
import { limits, maxEntries, maxEntriesBytes, proposalBytes } from "./budget.ts";

export type Waiting = { proposal: Proposal; bytes: number };

const itemsOf = (edit: Edit): number =>
  edit.request?.kind.case === "undoRun" ? maxItems.entry : itemsInEdit(edit);

/**
 * Takes the edits of the next group out of the list, in order. One that is not ready stays, and so do
 * the later ones of its client, but for a Stop (E14). No edit stands twice in a group (E3).
 */
export function takeGroup<T extends Waiting>(
  waiting: Array<T>,
  isReady: (next: T) => boolean = () => true,
  most: number = limits.proposals,
  passesOwn: (next: T) => boolean = () => false,
): Array<T> {
  const group: Array<T> = [];
  const left: Array<T> = [];
  const late = new Set<string>();
  const ids = new Set<string>();
  let [items, bytes] = [0, 0];

  for (const next of waiting) {
    const { clientId } = next.proposal.edit;

    if ((late.has(clientId) && !passesOwn(next)) || !isReady(next)) {
      late.add(clientId);
      left.push(next);
      continue;
    }

    const id = idOf(next.proposal.edit);

    items += 1 + itemsOf(next.proposal.edit);
    bytes += next.bytes + proposalBytes;

    const isFull =
      group.length === most || items > limits.items || bytes > limits.bytes || ids.has(id);

    if (group.length > 0 && isFull) {
      break;
    }

    ids.add(id);
    group.push(next);
  }

  const rest = waiting.splice(group.length + left.length);

  waiting.length = 0;

  for (const each of [...left, ...rest]) {
    waiting.push(each);
  }

  return group;
}

/** A replay flushes at 1 MiB of payload even when journal pages end elsewhere.
 * Changing the size of a load changes the core's peak memory. */
export type Replay = { bytes: number; more: boolean };

/** Cuts a list of entries into pieces that fit in one message. When more entries follow,
 * the caller keeps the unfinished piece for the next read. */
export function* inPieces(
  after: number,
  entries: ReadonlyArray<Uint8Array>,
  replay?: Replay,
): Generator<{ after: number; entries: Array<Uint8Array> }> {
  let piece: Array<Uint8Array> = [];
  let bytes = 0;
  let start = after;

  for (const [index, entry] of entries.entries()) {
    piece.push(entry);
    bytes += entry.length;

    const next = entries[index + 1];
    const total = (replay?.bytes ?? 0) + bytes;
    const flush = replay !== undefined && total >= 1024 * 1024;

    const full =
      next === undefined
        ? !replay?.more || bytes >= maxEntriesBytes
        : bytes + next.length > maxEntriesBytes;

    if (flush || full || piece.length === maxEntries) {
      if (replay !== undefined) {
        replay.bytes = flush ? 0 : total;
      }

      yield { after: start, entries: piece };
      start += piece.length;
      piece = [];
      bytes = 0;
    }
  }
}
