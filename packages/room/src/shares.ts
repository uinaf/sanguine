import { backlog } from "./budget.ts";

/** Counts what a room keeps without an answer. A client that has little never waits for the others. */
export type Shares = {
  /** Says no when it does not fit. Then nothing is counted. */
  readonly take: (client: string, bytes: number) => boolean;
  readonly give: (client: string, bytes: number) => void;
};

export function newShares(): Shares {
  const held = new Map<string, number>();
  let total = 0;

  const count = (client: string, bytes: number) => {
    const mine = (held.get(client) ?? 0) + bytes;

    total += bytes;

    if (mine > 0) {
      held.set(client, mine);
    } else {
      held.delete(client);
    }
  };

  return {
    take: (client, bytes) => {
      const isSmall = (held.get(client) ?? 0) + bytes <= backlog.shareBytes;
      const fits = total + bytes <= (isSmall ? backlog.roomBytes : backlog.commonBytes);

      if (fits) {
        count(client, bytes);
      }

      return fits;
    },
    give: (client, bytes) => {
      count(client, -bytes);
    },
  };
}
