import { snapshots } from "./budget.ts";

export type Gaps = {
  /**
   * Runs this step at once when the room decides nothing, else between two groups. It lets the next
   * groups pass first, but only a few, so a crowd that never pauses cannot hold it back for ever.
   * It fails with the reason of the stop when it had no turn before.
   */
  readonly run: <Result>(
    step: () => Result | Promise<Result>,
    stopped: AbortSignal,
  ) => Promise<Result>;
  /** The room decides groups from now on. */
  readonly begin: () => void;
  /** One group is over. */
  readonly pass: () => void;
  /** No group waits any more. */
  readonly end: () => void;
};

type Step = { readonly go: () => void; passed: number };

export function newGaps(nextTurn: () => Promise<void>): Gaps {
  const waiting = new Set<Step>();
  let isBusy = false;

  const goAll = (isDue: (step: Step) => boolean) => {
    for (const step of waiting) {
      if (isDue(step)) {
        waiting.delete(step);
        step.go();
      }
    }
  };

  return {
    begin: () => {
      isBusy = true;
    },
    pass: () => {
      for (const step of waiting) {
        step.passed += 1;
      }

      goAll(({ passed }) => passed >= snapshots.groups);
    },
    end: () => {
      isBusy = false;
      goAll(() => true);
    },
    run: async <Result>(step: () => Result | Promise<Result>, stopped: AbortSignal) => {
      await nextTurn();
      stopped.throwIfAborted();

      if (!isBusy) {
        return await step();
      }

      const turn = Promise.withResolvers<Result>();

      const mine = {
        passed: 0,
        go: () => {
          try {
            turn.resolve(step());
          } catch (error) {
            turn.reject(error);
          }
        },
      };

      const leave = () => {
        if (waiting.delete(mine)) {
          turn.reject(stopped.reason);
        }
      };

      waiting.add(mine);
      stopped.addEventListener("abort", leave, { once: true });

      try {
        return await turn.promise;
      } finally {
        stopped.removeEventListener("abort", leave);
      }
    },
  };
}
