import type { Run } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";

type Runs = ReadonlyArray<Run<AnyCanvas>>;

export type Who = { readonly agent: string; readonly person: string };

/** The position of the last Stop. An undo of a run that was still open counts as one (S13). */
export function lastStop(runs: Runs, wasOver: (run: number) => boolean): number {
  const stops = runs.flatMap(({ number, state }) => {
    if (state.case === "undone") {
      return wasOver(number) ? [] : [state.position];
    }

    const isStop =
      state.case === "ended" && state.reason === "stopped" && state.by.agent === undefined;

    return isStop ? [state.position] : [];
  });

  return Math.max(0, ...stops);
}

/**
 * Whether the agent was let in again after this Stop. A start that the Stop overtook is in the log too, and
 * its agent never got it. So a run of an earlier process counts only when it shows that somebody worked in it.
 */
export const hasWorkedAfter = (
  runs: Runs,
  position: number,
  isKnown: (run: number) => boolean,
): boolean =>
  runs.some(
    ({ number, changedObjects, state }) =>
      number > position &&
      (isKnown(number) ||
        changedObjects > 0 ||
        (state.case === "ended" && state.reason === "finished")),
  );

export const runsOf = (runs: Runs, { agent, person }: Who): Runs =>
  runs.filter((run) => run.agent === agent && run.person === person);
