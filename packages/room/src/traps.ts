import {
  type AnswerOutcome,
  decodeEntry,
  type Edit,
  RefusalReason,
} from "@sanguine.build/proto/v1";

import { maxTraps } from "./budget.ts";

/** The newest edits that stopped a core, for the next rooms of the canvas (R3). */
export type Traps = {
  /** They were together in a group that trapped. The next room decides each one alone. */
  readonly alone: Set<string>;
  /** The digest of each edit that trapped alone, by its number. No core gets that number again. */
  readonly taken: Map<string, string>;
  /** The clients whose edit trapped alone less than a minute ago. Each has a number in `taken`. */
  readonly blocked: Map<string, symbol>;
  readonly minute: () => Promise<void>;
};

export const newTraps = (minute: () => Promise<void>): Traps => ({
  ...{ alone: new Set(), taken: new Map(), blocked: new Map(), minute },
});

export const nameOf = ({ clientId, number, digest }: Edit): string =>
  `${number} ${digest.join()} ${clientId}`;

const numberOf = ({ clientId, number }: Edit): string => `${number} ${clientId}`;

function forgetOldest(names: Set<string> | Map<string, unknown>): void {
  for (const oldest of names.keys()) {
    if (names.size <= maxTraps) {
      return;
    }

    names.delete(oldest);
  }
}

async function block({ blocked, minute }: Traps, clientId: string): Promise<void> {
  const pause = Symbol("pause");

  blocked.set(clientId, pause);
  forgetOldest(blocked);
  await minute();

  if (blocked.get(clientId) === pause) {
    blocked.delete(clientId);
  }
}

export function blame(traps: Traps, edits: ReadonlyArray<Edit>): void {
  const { alone, taken } = traps;
  const [only] = edits;

  if (edits.length > 1) {
    for (const edit of edits) {
      alone.add(nameOf(edit));
    }

    forgetOldest(alone);
  } else if (only !== undefined) {
    taken.set(numberOf(only), only.digest.join());
    forgetOldest(taken);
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
