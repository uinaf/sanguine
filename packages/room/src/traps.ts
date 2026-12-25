import {
  type AnswerOutcome,
  decodeEntry,
  type Edit,
  RefusalReason,
} from "@sanguine.build/proto/v1";

import { blockedMs, heldMs, maxTraps } from "./budget.ts";

/** The newest edits that stopped a core, for the next rooms of the canvas (R3). */
export type Traps = {
  /** They were together in a group that trapped. The next room decides each one alone. */
  readonly alone: Set<string>;
  /** The digest of each edit that trapped alone, by its number. No core gets that number again. */
  readonly taken: Map<string, string>;
  /** The clients whose edit trapped alone less than a minute ago. Each has a number in `taken`. */
  readonly blocked: Map<string, symbol>;
  /** The edits that the core gave back wrongly. The operator knows them, and none is stored. */
  readonly held: Set<string>;
  /** The newest of them for each person, from the last minute. */
  readonly heldBy: Map<string, Edit>;
  /** Too many people have one, so no room of this canvas opens until the server starts again. */
  isClosed: boolean;
  readonly sleep: (ms: number) => Promise<void>;
};

export const newTraps = (sleep: (ms: number) => Promise<void>): Traps => ({
  ...{ alone: new Set(), taken: new Map(), blocked: new Map() },
  ...{ held: new Set(), heldBy: new Map(), isClosed: false, sleep },
});

export const mustStay = ({ alone, taken, held, isClosed }: Traps): boolean =>
  alone.size + taken.size + held.size > 0 || isClosed;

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

async function block({ blocked, sleep }: Traps, clientId: string): Promise<void> {
  const pause = Symbol("pause");

  blocked.set(clientId, pause);
  forgetOldest(blocked);
  await sleep(blockedMs);

  if (blocked.get(clientId) === pause) {
    blocked.delete(clientId);
  }
}

/** Says whether the operator hears of this edit for the first time. */
export function hold(traps: Traps, person: string, edit: Edit): boolean {
  const { held, heldBy, sleep } = traps;
  const isNew = !held.has(nameOf(edit));

  held.add(nameOf(edit));
  forgetOldest(held);
  heldBy.set(person, edit);
  void sleep(heldMs).then(() => {
    if (heldBy.get(person) === edit) {
      heldBy.delete(person);
    }
  });

  return isNew;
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

const reused = { case: "refused", value: { reason: RefusalReason.numberReused } } as const;

export function findInLog(edit: Edit, log: ReadonlyArray<Uint8Array>): AnswerOutcome | undefined {
  const digest = edit.digest.join();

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

  return undefined;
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

  const found = findInLog(edit, log);

  if (found !== undefined) {
    return found;
  }

  return trapped === edit.digest.join()
    ? { case: "refused", value: { reason: RefusalReason.trapped } }
    : reused;
}
