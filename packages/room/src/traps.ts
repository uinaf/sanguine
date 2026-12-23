import { decodeEntry, type Edit } from "@sanguine.build/proto/v1";

/** What the host remembers of the edits that stopped a core, for the next room of the canvas (R3). */
export type Traps = {
  /** They were together in a group that trapped. The next room decides each one alone. */
  readonly alone: Set<string>;
  /** They trapped alone. No core gets them again. */
  readonly refused: Set<string>;
};

export const newTraps = (): Traps => ({ alone: new Set(), refused: new Set() });

export const nameOf = ({ clientId, number, digest }: Edit): string =>
  `${number} ${digest.join()} ${clientId}`;

const isStored = (log: ReadonlyArray<Uint8Array>, edit: Edit): boolean =>
  log.some((bytes) => {
    const entry = decodeEntry(bytes);

    return (
      entry.ok && entry.value.clientId === edit.clientId && entry.value.editNumber === edit.number
    );
  });

/** Never refuses an edit that is in the log, because it is saved. */
export function blame(
  { alone, refused }: Traps,
  edits: ReadonlyArray<Edit>,
  log: ReadonlyArray<Uint8Array>,
): void {
  const [only] = edits;

  if (edits.length > 1) {
    for (const edit of edits) {
      alone.add(nameOf(edit));
    }
  } else if (only !== undefined && !isStored(log, only)) {
    refused.add(nameOf(only));
  }
}
