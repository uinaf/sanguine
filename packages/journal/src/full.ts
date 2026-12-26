import { is, literal, object, union } from "valibot";

import { fullForMs } from "./budget.ts";
import type { ClaimingJournal } from "./journal.ts";

type Hearing = {
  readonly steady: () => number;
  readonly began: (canvas: string) => void;
  readonly ended: () => void;
};

export type Space = {
  /** Gives the same journal, and hears what it answers. */
  readonly watch: <Kind extends Pick<ClaimingJournal, "commit" | "claim">>(journal: Kind) => Kind;
  /** For an error of this canvas that `isFull` knows. */
  readonly hearFull: (canvas: string) => void;
};

/** For a host that stops before its storage is really full. */
export class NoSpace extends Error {
  readonly code = "no_space";
}

const sqliteFull = 13;
const postgresDiskFull = "53100";

const Full = union([
  object({ code: literal("no_space") }),
  object({ errcode: literal(sqliteFull) }),
  object({ code: literal(postgresDiskFull) }),
]);

/** If this error, or one that caused it, says that the storage has no space left. */
export const isFull = (error: Error): boolean =>
  is(Full, error) || (Error.isError(error.cause) && isFull(error.cause));

/**
 * Tells the operator once when the storage is full, and once when it is over. A room tries again and
 * again, so each canvas counts only until it stores something, or until it has not asked for a while.
 */
export function openSpace({ steady, began, ended }: Hearing): Space {
  const lastFull = new Map<string, number>();
  let isTold = false;

  function hearFull(canvas: string): void {
    lastFull.set(canvas, steady());

    if (!isTold) {
      isTold = true;
      began(canvas);
    }
  }

  function hearStored(canvas: string): void {
    lastFull.delete(canvas);

    for (const [other, at] of lastFull) {
      if (steady() - at > fullForMs) {
        lastFull.delete(other);
      }
    }

    if (isTold && lastFull.size === 0) {
      isTold = false;
      ended();
    }
  }

  return {
    hearFull,
    watch: (journal) => ({
      ...journal,
      commit: async (batch) => {
        const answer = await journal.commit(batch);

        if (answer.tag === "stored") {
          hearStored(batch.canvas);
        } else if ("reason" in answer && answer.reason === "full") {
          hearFull(batch.canvas);
        }

        return answer;
      },
      claim: async (canvas, ...asked) => {
        const answer = await journal.claim(canvas, ...asked);

        if (answer.tag === "claimed") {
          hearStored(canvas);
        }

        return answer;
      },
    }),
  };
}
