import { nameBytes } from "./budget.ts";
import type { Journal, Snapshots } from "./journal.ts";

const encoder = new TextEncoder();

/** Whether a journal takes this name. The empty one is the log of the canvas itself. */
export const isName = (name: string): boolean =>
  name.length <= nameBytes &&
  name.isWellFormed() &&
  !name.includes("\0") &&
  encoder.encode(name).length <= nameBytes;

export function requireName(name: string): string {
  if (!isName(name)) {
    throw new Error(
      `the journal takes a name of at most ${nameBytes} bytes, without half of a surrogate pair and without U+0000, and not ${JSON.stringify(name.slice(0, 40))}`,
    );
  }

  return name;
}

function requirePlace(place: { canvas: string; history: string; log?: string }): void {
  requireName(place.canvas);
  requireName(place.history);
  requireName(place.log ?? "");
}

/**
 * Refuses a name that a database would change or not take. A store writes the same character in place
 * of each half of a surrogate pair, so two canvases would become one.
 */
export function withNames(
  newHistory: () => string,
  open: (newHistory: () => string) => Journal,
): Journal {
  return checkNames(open(() => requireName(newHistory())));
}

export function checkNames(journal: Journal): Journal {
  return {
    claim: async (canvas) => journal.claim(requireName(canvas)),
    commit: async (batch) => {
      requirePlace(batch);
      requireName(batch.batchId);

      return journal.commit(batch);
    },
    read: async (from, after) => {
      requirePlace(from);

      return journal.read(from, after);
    },
    find: async (from, ids) => {
      requirePlace(from);

      return journal.find(from, ids);
    },
    renew: async (owner) => {
      requirePlace(owner);

      return journal.renew(owner);
    },
  };
}

function requireNumber(number: number): void {
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error(`the journal takes a whole number from 0 on, and not ${number}`);
  }
}

export function checkSnapshotNames(snapshots: Snapshots): Snapshots {
  return {
    beginSnapshot: async (owner, name, position) => {
      requirePlace(owner);
      requireNumber(position);

      return snapshots.beginSnapshot(owner, requireName(name), position);
    },
    writePart: async (part) => {
      requireName(part.canvas);
      requireName(part.name);
      requireNumber(part.number);

      return snapshots.writePart(part);
    },
    publishSnapshot: async (owner, name, parts) => {
      requirePlace(owner);
      requireNumber(parts);

      return snapshots.publishSnapshot(owner, requireName(name), parts);
    },
    storeVerdict: async (owner, name, isGood) => {
      requirePlace(owner);

      return snapshots.storeVerdict(owner, requireName(name), isGood);
    },
    removeSnapshot: async (owner, name, why) => {
      requirePlace(owner);

      return snapshots.removeSnapshot(owner, requireName(name), why);
    },
    deleteLeftover: async (canvas) => snapshots.deleteLeftover(requireName(canvas)),
    listSnapshots: async (from) => {
      requirePlace(from);

      return snapshots.listSnapshots(from);
    },
    readPart: async (from, name, number) => {
      requirePlace(from);
      requireNumber(number);

      return snapshots.readPart(from, requireName(name), number);
    },
  };
}
