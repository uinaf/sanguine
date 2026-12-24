import { maxBytes, maxItems, type Proposal } from "@sanguine.build/proto/internal/core";
import { itemsInEdit } from "@sanguine.build/proto/v1";

const limits = { proposals: 256, items: maxItems.coreInput, bytes: maxBytes.coreInput };
const maxEntries = 10_000;
const maxEntriesBytes = 4 * 1024 * 1024;

const proposalBytes = 256;

export type Waiting = { proposal: Proposal; bytes: number };

/** Takes the edits of the next group out of the list, in order and at least one. */
export function takeGroup<T extends Waiting>(waiting: Array<T>): Array<T> {
  let [count, items, bytes] = [0, 0, 0];

  for (const next of waiting) {
    items += 1 + itemsInEdit(next.proposal.edit);
    bytes += next.bytes + proposalBytes;

    const isFull = count === limits.proposals || items > limits.items || bytes > limits.bytes;

    if (count > 0 && isFull) {
      break;
    }

    count += 1;
  }

  return waiting.splice(0, count);
}

/** Cuts a list of entries into pieces that fit in one message. */
export function* inPieces(
  after: number,
  entries: ReadonlyArray<Uint8Array>,
): Generator<{ after: number; entries: Array<Uint8Array> }> {
  let piece: Array<Uint8Array> = [];
  let bytes = 0;
  let start = after;

  for (const entry of entries) {
    if (
      piece.length === maxEntries ||
      (piece.length > 0 && bytes + entry.length > maxEntriesBytes)
    ) {
      yield { after: start, entries: piece };
      start += piece.length;
      piece = [];
      bytes = 0;
    }

    piece.push(entry);
    bytes += entry.length;
  }

  if (piece.length > 0) {
    yield { after: start, entries: piece };
  }
}
