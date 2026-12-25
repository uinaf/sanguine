import type { Reading } from "./break.ts";
import type { Planned } from "./promises.ts";

export type Mark = { reached: number; next: string };

/**
 * How far the main demo gets today: the last step that holds, and what the test says about the next
 * one. `verify` fails when the demo gets less far, further, or says something else. Whoever brings
 * the next step moves both lines.
 */
export const mark: Mark = {
  reached: 1,
  next: "step 2, writer of the 40 changes: wanted the planner in one run for ann, got the planner without a run",
};

export const demoTest = {
  file: "lab/test/board.test.ts",
  name: "the main demo gets exactly as far as its mark",
};

/** The mistakes that the demo must catch, by the number of the step that catches them. */
export const demoBreaks: ReadonlyMap<number, ReadonlyArray<string>> = new Map([
  [2, ["an-entry-loses-its-run"]],
  [4, ["runs-only-in-memory"]],
  [5, ["undo-overwrites-later-work", "undo-empties-a-field", "undo-takes-two-entries"]],
  [6, ["undo-hides-a-skip"]],
  [7, ["undo-answers-only-from-memory"]],
  [8, ["an-undo-leaves-its-run-open"]],
  [9, ["undo-shows-before-it-is-stored"]],
]);

/**
 * What keeps the mark from standing where it stands. A step that it has reached needs each of its
 * breaks, caught by the demo itself. The breaks of a later step must still be planned.
 */
export function findUnproven(
  { reached }: Pick<Mark, "reached">,
  readings: ReadonlyArray<Reading>,
  planned: ReadonlyArray<Pick<Planned, "name">>,
): Array<string> {
  const caught = new Set(
    readings.flatMap((each) =>
      each.tag === "read" &&
      each.planted.check.tag === "test" &&
      each.planted.check.file === demoTest.file &&
      each.planted.check.name === demoTest.name
        ? [each.planted.name]
        : [],
    ),
  );

  return [...demoBreaks].flatMap(([step, names]) =>
    names.flatMap((name) => {
      if (step <= reached) {
        return caught.has(name) ? [] : [`step ${step}: the demo catches no break ${name}`];
      }

      return planned.some((each) => each.name === name)
        ? []
        : [`step ${step}: ${name} is not planned any more, and the mark is still before it`];
    }),
  );
}
