import { type InferOutput, number, object, record, string } from "valibot";

import type { Counts, Measured } from "./counts.ts";

/** `why` says why the numbers of a step are what they are since they last changed. */
export const Budget = record(
  string(),
  record(string(), object({ why: string(), counts: record(string(), number()) })),
);

export type Budget = InferOutput<typeof Budget>;

export type Change = {
  step: string;
  count: string;
  old: number | undefined;
  new: number | undefined;
};

type Step = { workload: string; name: string; counts: Counts };

const flatten = (measured: Measured): Array<Step> =>
  Object.entries(measured).flatMap(([workload, steps]) =>
    Object.entries(steps).map(([name, counts]) => ({ workload, name, counts })),
  );

const countsOf = (budget: Budget): Measured =>
  Object.fromEntries(
    Object.entries(budget).map(([workload, steps]) => [
      workload,
      Object.fromEntries(Object.entries(steps).map(([name, { counts }]) => [name, counts])),
    ]),
  );

const nameOf = ({ workload, name }: Step): string => `${workload}, ${name}`;

/** Every count that is not the same, up or down, and every step that only one side has. */
export function compareCounts(old: Measured, now: Measured): Array<Change> {
  const steps = new Map<string, { old: Counts; new: Counts }>();

  for (const step of flatten(old)) {
    steps.set(nameOf(step), { old: step.counts, new: {} });
  }

  for (const step of flatten(now)) {
    steps.set(nameOf(step), { old: steps.get(nameOf(step))?.old ?? {}, new: step.counts });
  }

  return [...steps].flatMap(([step, both]) =>
    [...new Set([...Object.keys(both.old), ...Object.keys(both.new)])].flatMap((count) => {
      const [before, after] = [both.old[count], both.new[count]];

      return before === after ? [] : [{ step, count, old: before, new: after }];
    }),
  );
}

export const compareWithBudget = (budget: Budget, now: Measured): Array<Change> =>
  compareCounts(countsOf(budget), now);

/** Takes the new numbers. A step that did not change keeps its old reason. */
export function accept(budget: Budget, now: Measured, why: string): Budget {
  return Object.fromEntries(
    Object.entries(now).map(([workload, steps]) => [
      workload,
      Object.fromEntries(
        Object.entries(steps).map(([name, counts]) => {
          const old = budget[workload]?.[name];

          const isSame =
            old !== undefined &&
            compareCounts({ a: { b: old.counts } }, { a: { b: counts } }).length === 0;

          return [name, isSame ? old : { why, counts }];
        }),
      ),
    ]),
  );
}
