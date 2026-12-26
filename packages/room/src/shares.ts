import { leastSharedBytes, type Memory, usualMemory } from "./budget.ts";

/** Counts what a room keeps without an answer. A client that has little never waits for the others. */
export type Shares = {
  /**
   * Gives the way to free the bytes again, or nothing when they do not fit. `isUnread` is for a message
   * that waits for its turn: it can be a drag itself, so it takes nothing from the drags of its client.
   */
  readonly take: (client: string, bytes: number, isUnread?: boolean) => (() => void) | undefined;
  /** What the edits of this client leave free in its place, and those of all clients in all places. */
  readonly left: (client: string) => { readonly own: number; readonly all: number };
};

const isWithin = (value: number, least: number, most: number): boolean =>
  Number.isInteger(value) && value >= least && value <= most;

/** Refuses numbers with which an edit would never fit. */
export function memoryOf(chosen: Partial<Memory> = {}): Memory {
  const memory = { ...usualMemory, ...chosen };

  if (!(
    isWithin(memory.connections, 1, usualMemory.connections) &&
    isWithin(memory.placeBytes, 0, usualMemory.placeBytes) &&
    isWithin(memory.sharedBytes, leastSharedBytes, usualMemory.sharedBytes) &&
    isWithin(memory.keptPieceBytes, 0, usualMemory.keptPieceBytes) &&
    isWithin(memory.keptLogBytes, 0, usualMemory.keptLogBytes) &&
    isWithin(memory.dragObjects, 1, usualMemory.dragObjects)
  )) {
    throw new RangeError(
      `a host can only lower what a room holds, to one connection and ${leastSharedBytes} shared bytes at least: ${JSON.stringify(memory)}`,
    );
  }

  return memory;
}

const add = (sums: Map<string, number>, client: string, bytes: number) => {
  const sum = (sums.get(client) ?? 0) + bytes;

  if (sum > 0) {
    sums.set(client, sum);
  } else {
    sums.delete(client);
  }
};

/** `taken` hears of each edit that went into a place, because drags use only what edits leave free. */
export function newShares(
  { connections, placeBytes, sharedBytes }: Memory,
  taken: (client: string) => void = () => {},
): Shares {
  const places = new Map<string, number>();
  const unread = new Map<string, number>();
  let shared = 0;
  let own = 0;

  const count = (client: string, bytes: number, isUnread: boolean) => {
    own += bytes;
    add(places, client, bytes);

    if (isUnread) {
      add(unread, client, bytes);
    }
  };

  return {
    left: (client) => ({
      own: placeBytes - (places.get(client) ?? 0) + (unread.get(client) ?? 0),
      all: connections * placeBytes - own,
    }),
    take: (client, bytes, isUnread = false) => {
      const fitsItsPlace = (places.get(client) ?? 0) + bytes <= placeBytes;

      if (fitsItsPlace && own + bytes <= connections * placeBytes) {
        count(client, bytes, isUnread);
        taken(client);

        return () => count(client, -bytes, isUnread);
      }

      if (shared + bytes > sharedBytes) {
        return undefined;
      }

      shared += bytes;

      return () => {
        shared -= bytes;
      };
    },
  };
}
