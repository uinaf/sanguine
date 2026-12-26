import { leastSharedBytes, type Memory, usualMemory } from "./budget.ts";

/** Counts what a room keeps without an answer. A client that has little never waits for the others. */
export type Shares = {
  /** Gives the way to free the bytes again, or nothing when they do not fit. */
  readonly take: (client: string, bytes: number) => (() => void) | undefined;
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
    isWithin(memory.dragObjects, 1, usualMemory.dragObjects)
  )) {
    throw new RangeError(
      `a host can only lower what a room holds, to one connection and ${leastSharedBytes} shared bytes at least: ${JSON.stringify(memory)}`,
    );
  }

  return memory;
}

/** `taken` hears of each edit that went into a place, because drags use only what edits leave free. */
export function newShares(
  { connections, placeBytes, sharedBytes }: Memory,
  taken: (client: string) => void = () => {},
): Shares {
  const places = new Map<string, number>();
  let shared = 0;
  let own = 0;

  const count = (client: string, bytes: number) => {
    const mine = (places.get(client) ?? 0) + bytes;

    own += bytes;

    if (mine > 0) {
      places.set(client, mine);
    } else {
      places.delete(client);
    }
  };

  return {
    left: (client) => ({
      own: placeBytes - (places.get(client) ?? 0),
      all: connections * placeBytes - own,
    }),
    take: (client, bytes) => {
      const fitsItsPlace = (places.get(client) ?? 0) + bytes <= placeBytes;

      if (fitsItsPlace && own + bytes <= connections * placeBytes) {
        count(client, bytes);
        taken(client);

        return () => count(client, -bytes);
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
