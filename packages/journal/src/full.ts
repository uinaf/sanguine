import { fullForMs } from "./budget.ts";
import type { Journal } from "./journal.ts";

type Hearing = {
  readonly steady: () => number;
  readonly began: (canvas: string) => void;
  readonly ended: () => void;
};

/**
 * Tells the operator once when the storage is full, and once when it is over. A room sends a batch that
 * does not fit again and again, so each canvas counts only until it stores something, or until it has not
 * asked for a while.
 */
export function tellFull<Kind extends Pick<Journal, "commit">>(
  journal: Kind,
  { steady, began, ended }: Hearing,
): Kind {
  const lastFull = new Map<string, number>();
  let isTold = false;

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
    ...journal,
    commit: async (batch) => {
      const answer = await journal.commit(batch);

      if (answer.tag === "stored") {
        hearStored(batch.canvas);
      } else if ("reason" in answer && answer.reason === "full") {
        lastFull.set(batch.canvas, steady());

        if (!isTold) {
          isTold = true;
          began(batch.canvas);
        }
      }

      return answer;
    },
  };
}
