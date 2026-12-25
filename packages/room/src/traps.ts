import { settledIn } from "@sanguine.build/core";
import { type AnswerOutcome, type Edit, RefusalReason } from "@sanguine.build/proto/v1";

import { blockedMs, heldMs, maxTraps } from "./budget.ts";

type Held = {
  readonly name: string;
  readonly clientId: string;
  readonly number: number;
  readonly over: AbortController;
};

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
  readonly heldBy: Map<string, Held>;
  /** Too many people have one, so no room of this canvas opens until the server starts again. */
  readonly closed: AbortController;
  /** A core stopped at a snapshot of this canvas. It takes no more until the server starts again. */
  hasLostSnapshots: boolean;
  readonly sleep: (ms: number, stopped: AbortSignal) => Promise<void>;
};

export const newTraps = (sleep: Traps["sleep"]): Traps => ({
  ...{ alone: new Set(), taken: new Map(), blocked: new Map() },
  ...{ held: new Set(), heldBy: new Map(), closed: new AbortController(), sleep },
  hasLostSnapshots: false,
});

export const mustStay = ({ alone, taken, held, closed, hasLostSnapshots }: Traps): boolean =>
  hasLostSnapshots || alone.size + taken.size + held.size > 0 || closed.signal.aborted;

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

async function block({ blocked, closed, sleep }: Traps, clientId: string): Promise<void> {
  const pause = Symbol("pause");

  blocked.set(clientId, pause);
  forgetOldest(blocked);
  await sleep(blockedMs, closed.signal);

  if (blocked.get(clientId) === pause) {
    blocked.delete(clientId);
  }
}

async function count({ heldBy, closed, sleep }: Traps, person: string, newest: Held) {
  heldBy.get(person)?.over.abort();
  heldBy.set(person, newest);
  await sleep(heldMs, AbortSignal.any([closed.signal, newest.over.signal]));

  if (heldBy.get(person) === newest) {
    heldBy.delete(person);
  }
}

/** Says whether the operator hears of this edit for the first time. */
export function hold(traps: Traps, person: string, edit: Edit): boolean {
  const { clientId, number } = edit;
  const name = nameOf(edit);
  const isNew = !traps.held.has(name);

  traps.held.add(name);
  forgetOldest(traps.held);
  void count(traps, person, { name, clientId, number, over: new AbortController() });

  return isNew;
}

/** An edit that got its answer is not held any more, and counts no longer. */
export function letGo({ held, heldBy }: Traps, edit: Edit): void {
  const name = nameOf(edit);

  if (!held.delete(name)) {
    return;
  }

  for (const [person, newest] of heldBy) {
    if (newest.name === name) {
      newest.over.abort();
      heldBy.delete(person);
    }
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

export function isEntryFor(entry: Uint8Array, { clientId, number, digest }: Edit): boolean {
  const saved = settledIn(entry);

  return (
    saved?.clientId === clientId && saved.number === number && saved.digest.join() === digest.join()
  );
}

const reused = { case: "refused", value: { reason: RefusalReason.numberReused } } as const;

export function findInLog(edit: Edit, log: ReadonlyArray<Uint8Array>): AnswerOutcome | undefined {
  const digest = edit.digest.join();

  for (const [index, bytes] of log.entries()) {
    const saved = settledIn(bytes);

    if (saved?.clientId === edit.clientId && saved.number === edit.number) {
      return saved.digest.join() === digest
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
