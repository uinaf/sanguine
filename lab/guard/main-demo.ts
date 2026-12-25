import type { Reading } from "./break.ts";

export type Mark = { reached: number; next: string };

/**
 * How far the main demo gets today: the last step that holds, and what the test says about the next
 * one. `verify` fails when the demo gets less far, further, or says something else. Whoever brings
 * the next step moves both lines.
 */
export const mark: Mark = {
  reached: 3,
  next: "step 4, the button for the undo: wanted the name of the run, got a test that does not look yet",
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

/** The steps that the mark has reached and whose breaks the demo itself does not catch. */
export function findUnproven(
  { reached }: Pick<Mark, "reached">,
  readings: ReadonlyArray<Reading>,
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
    names
      .values()
      .filter((name) => step <= reached && !caught.has(name))
      .map((name) => `step ${step}: the demo catches no break ${name}`)
      .toArray(),
  );
}
