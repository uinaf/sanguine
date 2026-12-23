import { type Change, maxBytes, type Proposal } from "@sanguine.build/proto/v1";

const limits = { proposals: 256, items: 100_000, bytes: maxBytes.coreInput };
const maxEntries = 10_000;
const maxEntriesBytes = 4 * 1024 * 1024;

const proposalBytes = 256;

export type Waiting = { proposal: Proposal; bytes: number };

const itemsInChange = ({ kind }: Change): number =>
  1 + (kind.case === "create" ? kind.value.fields.length : 0);

const itemsIn = ({ edit }: Proposal): number =>
  1 + edit.changes.reduce((sum, change) => sum + itemsInChange(change), 0);

/** An edit that does not fit alone would stop the core each time that its client sends it. */
export const fitsAlone = (proposal: Proposal): boolean => itemsIn(proposal) <= limits.items;

/** Takes the edits of the next group out of the list, in order and at least one. */
export function takeGroup(waiting: Array<Waiting>): Array<Proposal> {
  let [count, items, bytes] = [0, 0, 0];

  for (const next of waiting) {
    items += itemsIn(next.proposal);
    bytes += next.bytes + proposalBytes;

    const isFull = count === limits.proposals || items > limits.items || bytes > limits.bytes;

    if (count > 0 && isFull) {
      break;
    }

    count += 1;
  }

  return waiting.splice(0, count).map(({ proposal }) => proposal);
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
