import { backlog } from "./budget.ts";

/** Counts what a room keeps without an answer. A client that has little never waits for the others. */
export type Shares = {
  /** Gives the way to free the bytes again, or nothing when they do not fit. */
  readonly take: (client: string, bytes: number) => (() => void) | undefined;
};

export function newShares(): Shares {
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
      const fitsItsPlace = (places.get(client) ?? 0) + bytes <= backlog.placeBytes;

      if (fitsItsPlace && own + bytes <= backlog.places * backlog.placeBytes) {
        count(client, bytes);

        return () => count(client, -bytes);
      }

      if (shared + bytes > backlog.sharedBytes) {
        return undefined;
      }

      shared += bytes;

      return () => {
        shared -= bytes;
      };
    },
  };
}
