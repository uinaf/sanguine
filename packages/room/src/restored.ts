import type { Claim } from "@sanguine.build/journal";
import type { Edit } from "@sanguine.build/proto/v1";

const noRun = Number.MAX_SAFE_INTEGER;

/**
 * Up to which position the canvas still has what it had in this history. After a restore, a higher one
 * can mean something else. Nothing counts from a history that nobody knows (E11, E15).
 */
export function countsTo(
  { history, earlier }: Pick<Claim, "history" | "earlier">,
  countsIn: string,
) {
  const from = earlier.findIndex((restore) => restore.history === countsIn);

  if (countsIn === history) {
    return Number.MAX_SAFE_INTEGER;
  }

  return from === -1 ? 0 : Math.min(...earlier.slice(from).map(({ backTo }) => backTo));
}

/**
 * The number of a run is a position, so it counts only in a history that has that run (E11). After a
 * restore another run can have the number. The core cannot see that, so it gets a number that no run
 * has. It still finds an edit that is saved, and refuses every other one.
 */
export function forgetOldRuns(claim: Pick<Claim, "history" | "earlier">): (edit: Edit) => Edit {
  const begin = claim.earlier.at(-1)?.backTo ?? 0;

  const isOver = (run: number, edit: Edit): boolean =>
    run <= begin || edit.countsIn !== claim.history;

  return (edit) => {
    const { run, request } = edit;

    const target =
      request?.kind.case === "endRun" || request?.kind.case === "undoRun"
        ? request.kind.value.run
        : 0;

    const isLost =
      (run > 0 && isOver(run, edit)) ||
      target > countsTo(claim, edit.countsIn) ||
      (request?.kind.case === "endRun" && target <= begin);

    if (!isLost) {
      return edit;
    }

    return request?.kind.case === "undoRun"
      ? {
          ...{ ...edit, run: noRun },
          request: {
            ...request,
            kind: { case: "undoRun", value: { ...request.kind.value, run: noRun } },
          },
        }
      : { ...edit, run: noRun };
  };
}
