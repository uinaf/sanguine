import type { Claim } from "@sanguine.build/journal";
import type { Edit } from "@sanguine.build/proto/v1";

const noRun = Number.MAX_SAFE_INTEGER;

/**
 * Up to which position an agent of this history has seen what the canvas has now (E15). After a restore
 * it can have seen what is gone. Nothing counts from a history that nobody knows.
 */
export function countsTo({ history, earlier }: Pick<Claim, "history" | "earlier">, seenIn: string) {
  const from = earlier.findIndex((restore) => restore.history === seenIn);

  if (seenIn === history) {
    return Number.MAX_SAFE_INTEGER;
  }

  return from === -1 ? 0 : Math.min(...earlier.slice(from).map(({ backTo }) => backTo));
}

/**
 * A run counts only in the history in which it began (E11), but the core reads it as open in the log.
 * So the core gets a number that no run has, for the run in which an agent acts and for a run that
 * somebody ends. It still finds an edit that is saved, and refuses every other one. An older run can
 * be undone, so the number in an undo stays.
 */
export function forgetOldRuns({ earlier }: Pick<Claim, "earlier">): (edit: Edit) => Edit {
  const begin = earlier.at(-1)?.backTo ?? 0;
  const isOld = (run: number): boolean => run > 0 && run <= begin;

  return (edit) => {
    const { run, request } = edit;
    const acting = isOld(run) ? noRun : run;

    if (request?.kind.case === "endRun" && isOld(request.kind.value.run)) {
      const { value } = request.kind;

      return {
        ...edit,
        run: acting,
        request: { ...request, kind: { case: "endRun", value: { ...value, run: noRun } } },
      };
    }

    return acting === run ? edit : { ...edit, run: acting };
  };
}
