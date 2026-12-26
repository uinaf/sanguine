import { is, literal, object, union } from "valibot";

import { fullForMs } from "./budget.ts";
import type { ClaimingJournal } from "./journal.ts";

export { fileSpace, objectSpace } from "./budget.ts";

type Hearing = {
  readonly steady: () => number;
  readonly began: (canvas: string) => void;
  readonly ended: () => void;
  readonly low: {
    readonly ask: () => { readonly leftBytes: number; readonly below: number };
    readonly tell: (leftBytes: number) => void;
  };
};

export type Space = {
  /** Gives the same journal, and hears what it answers. */
  readonly watch: <Kind extends Pick<ClaimingJournal, "commit" | "claim">>(journal: Kind) => Kind;
  /** For an error of this canvas that `isFull` knows. */
  readonly hearFull: (canvas: string) => void;
  /** Asks how much is left. Each save does it too, so this is for a host whose disk others fill. */
  readonly look: () => void;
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
export function openSpace({ steady, began, ended, low }: Hearing): Space {
  const lastFull = new Map<string, { readonly at: number; readonly isSave: boolean }>();
  let isTold = false;
  let isLow = false;

  function look(): void {
    const { leftBytes, below } = low.ask();

    if (!isLow && leftBytes < below) {
      isLow = true;
      low.tell(leftBytes);
    } else if (leftBytes >= below * 1.25) {
      isLow = false;
    }
  }

  function hear(canvas: string, isSave: boolean): void {
    const wasSave = lastFull.get(canvas)?.isSave === true;

    lastFull.set(canvas, { at: steady(), isSave: isSave || wasSave });

    if (!isTold) {
      isTold = true;
      began(canvas);
    }
  }

  function hearStored(canvas: string): void {
    lastFull.delete(canvas);

    for (const [other, { at }] of lastFull) {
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
    look,
    hearFull: (canvas) => {
      hear(canvas, false);
    },
    watch: (journal) => ({
      ...journal,
      commit: async (batch) => {
        const answer = await journal.commit(batch);

        if (answer.tag === "stored") {
          hearStored(batch.canvas);
          look();
        } else if ("reason" in answer && answer.reason === "full") {
          hear(batch.canvas, true);
        }

        return answer;
      },
      claim: async (canvas, ...asked) => {
        const answer = await journal.claim(canvas, ...asked);

        if (answer.tag === "claimed" && lastFull.get(canvas)?.isSave === false) {
          hearStored(canvas);
        }

        return answer;
      },
    }),
  };
}
