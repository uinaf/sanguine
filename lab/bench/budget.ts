import { type InferOutput, number, object, record, string } from "valibot";

import type { Counts, Measured } from "./counts.ts";

/**
 * `why` says why the numbers of a step are what they are since they last changed. The bytes of the
 * core are a limit and no count, so a small change of the core changes no budget.
 */
export const Budget = object({
  mostBytesOfTheCore: object({ plain: number(), brotli: number() }),
  workloads: record(
    string(),
    record(string(), object({ why: string(), counts: record(string(), number()) })),
  ),
  removed: record(string(), string()),
});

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
    Object.entries(budget.workloads).map(([workload, steps]) => [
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
  const workloads = Object.fromEntries(
    Object.entries(now).map(([workload, steps]) => [
      workload,
      Object.fromEntries(
        Object.entries(steps).map(([name, counts]) => {
          const old = budget.workloads[workload]?.[name];

          const isSame =
            old !== undefined &&
            compareCounts({ a: { b: old.counts } }, { a: { b: counts } }).length === 0;

          return [name, isSame ? old : { why, counts }];
        }),
      ),
    ]),
  );

  return { ...budget, workloads };
}

/** The steps, and the counts of a step, that are in the budget and that nobody counted. */
export function findGone(budget: Budget, now: Measured): Array<string> {
  const steps = new Set(flatten(now).map(nameOf));

  return [
    ...new Set(
      compareWithBudget(budget, now)
        .filter((change) => change.new === undefined)
        .map(({ step, count }) => (steps.has(step) ? `${step}: ${count}` : step)),
    ),
  ];
}

/** Takes one step or one count out, and keeps the reason. */
export function remove(budget: Budget, gone: string, why: string): Budget {
  const workloads = Object.fromEntries(
    Object.entries(budget.workloads).map(([workload, steps]) => [
      workload,
      Object.fromEntries(
        Object.entries(steps)
          .filter(([name]) => nameOf({ workload, name, counts: {} }) !== gone)
          .map(([name, { counts, ...step }]) => [
            name,
            {
              ...step,
              counts: Object.fromEntries(
                Object.entries(counts).filter(
                  ([count]) => `${nameOf({ workload, name, counts })}: ${count}` !== gone,
                ),
              ),
            },
          ]),
      ),
    ]),
  );

  return { ...budget, workloads, removed: { ...budget.removed, [gone]: why } };
}
