import { leastSharedBytes, type Memory, usualMemory } from "./budget.ts";

/** Counts what a room keeps without an answer. A client that has little never waits for the others. */
export type Shares = {
  /** Gives the way to free the bytes again, or nothing when they do not fit. */
  readonly take: (client: string, bytes: number) => (() => void) | undefined;
};

/** Refuses numbers with which an edit would never fit. */
export function memoryOf(chosen: Partial<Memory> = {}): Memory {
  const memory = { ...usualMemory, ...chosen };
  const { connections, placeBytes, sharedBytes, keptPieceBytes } = memory;

  if (!(
    connections >= 1 &&
    placeBytes >= 0 &&
    keptPieceBytes >= 0 &&
    sharedBytes >= leastSharedBytes
  )) {
    throw new RangeError(
      `a room needs one connection or more and ${leastSharedBytes} shared bytes, and nothing can be negative: ${JSON.stringify(memory)}`,
    );
  }

  return memory;
}

export function newShares({ connections, placeBytes, sharedBytes }: Memory): Shares {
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
    take: (client, bytes) => {
      const fitsItsPlace = (places.get(client) ?? 0) + bytes <= placeBytes;

      if (fitsItsPlace && own + bytes <= connections * placeBytes) {
        count(client, bytes);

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
