import {
  type AnswerOutcome,
  decodeEntry,
  type Edit,
  RefusalReason,
} from "@sanguine.build/proto/v1";

/** The edits that stopped a core, for the next rooms of the canvas (R3), until the server ends. */
export type Traps = {
  /** They were together in a group that trapped. The next room decides each one alone. */
  readonly alone: Set<string>;
  /** The digest of each edit that trapped alone, by its number. No core gets that number again. */
  readonly taken: Map<string, string>;
  /** The clients whose edit trapped alone less than a minute ago. Each has a number in `taken`. */
  readonly blocked: Set<string>;
  readonly minute: () => Promise<void>;
};

export const newTraps = (minute: () => Promise<void>): Traps => ({
  ...{ alone: new Set(), taken: new Map(), blocked: new Set(), minute },
});

export const nameOf = ({ clientId, number, digest }: Edit): string =>
  `${number} ${digest.join()} ${clientId}`;

const numberOf = ({ clientId, number }: Edit): string => `${number} ${clientId}`;

async function block({ blocked, minute }: Traps, clientId: string): Promise<void> {
  blocked.add(clientId);
  await minute();
  blocked.delete(clientId);
}

export function blame(traps: Traps, edits: ReadonlyArray<Edit>): void {
  const { alone, taken } = traps;
  const [only] = edits;

  if (edits.length > 1) {
    for (const edit of edits) {
      alone.add(nameOf(edit));
    }
  } else if (only !== undefined) {
    taken.set(numberOf(only), only.digest.join());
    void block(traps, only.clientId);
  }
}

/** The answer to an edit whose number trapped, without a core. What the log has always wins. */
export function answerFromLog(
  { taken }: Traps,
  edit: Edit,
  log: ReadonlyArray<Uint8Array>,
): AnswerOutcome | undefined {
  const trapped = taken.get(numberOf(edit));

  if (trapped === undefined) {
    return undefined;
  }

  const digest = edit.digest.join();
  const reused = { case: "refused", value: { reason: RefusalReason.numberReused } } as const;

  for (const [index, bytes] of log.entries()) {
    const entry = decodeEntry(bytes);

    if (
      entry.ok &&
      entry.value.clientId === edit.clientId &&
      entry.value.editNumber === edit.number
    ) {
      return entry.value.digest.join() === digest
        ? { case: "saved", value: { position: index + 1 } }
        : reused;
    }
  }

  return trapped === digest
    ? { case: "refused", value: { reason: RefusalReason.trapped } }
    : reused;
}
