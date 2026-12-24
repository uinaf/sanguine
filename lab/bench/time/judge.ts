import { CouldNotRun } from "../../../tools/exit.ts";
import type { Name, Steps } from "./reading.ts";

export const wholeWorkload = "the whole workload";
export const usualBlocks = 16;

const luck = 0.02;

const names: ReadonlyArray<Name> = [
  "timeMs",
  "cpuMs",
  "serverPeakKiB",
  "tabsPeakKiB",
  "serverKeptKiB",
  "tabsKeptKiB",
];

const added: ReadonlySet<Name> = new Set(["timeMs", "cpuMs"]);

/** How much more a build may use. `trial.ts` shows what these numbers find and what they miss. */
export const margins = {
  whole: {
    ...{ timeMs: 0.1, cpuMs: 0.1 },
    ...{ serverPeakKiB: 0.1, tabsPeakKiB: 0.1, serverKeptKiB: 0.01, tabsKeptKiB: 0.01 },
  },
  step: {
    ...{ timeMs: 0.25, cpuMs: 0.25 },
    ...{ serverPeakKiB: 0.25, tabsPeakKiB: 0.25, serverKeptKiB: 0.01, tabsKeptKiB: 0.01 },
  },
} as const satisfies Record<string, Record<Name, number>>;

/** Two rounds of each build, taken as old, new, new, old or the other way round. */
export type Block = { old: [Steps, Steps]; new: [Steps, Steps] };

export type Measured = ReadonlyMap<string, ReadonlyArray<Block>>;

/** What a complete run holds. */
export type Expected = { blocks: number; steps: ReadonlyMap<string, ReadonlySet<string>> };

export type Answer = "worse" | "not worse" | "cannot tell";

export type Compared = {
  workload: string;
  step: string;
  reading: Name;
  /** Medians of all rounds. */
  old: number;
  new: number;
  /** New against old in the same block, where 0.1 is 10% more: the middle, the best, the worst. */
  change: number;
  lowest: number;
  highest: number;
  margin: number;
  /** Blocks in which the new build used more, and blocks in which it stayed below the margin. */
  lost: number;
  below: number;
  blocks: number;
  answer: Answer;
};

export type Judged = { answer: Answer; compared: Array<Compared> };

/** How many blocks must agree, so that a fair coin does the same in 2 of 100 runs at most. */
export function mostBlocks(blocks: number): number {
  let ways = 1;
  let chance = 0;

  for (let agree = blocks; ; agree -= 1) {
    chance += ways / 2 ** blocks;

    if (chance > luck) {
      return agree + 1;
    }

    ways = (ways * agree) / (blocks - agree + 1);
  }
}

function median(values: ReadonlyArray<number>): number {
  const sorted = values.toSorted((one, other) => one - other);
  const middle = sorted.length / 2;

  return (
    ((sorted[Math.ceil(middle) - 1] ?? Number.NaN) + (sorted[Math.floor(middle)] ?? Number.NaN)) / 2
  );
}

function answerOf(logs: ReadonlyArray<number>, limit: number): Answer {
  const most = mostBlocks(logs.length);

  if (logs.filter((log) => log < limit).length >= most) {
    return "not worse";
  }

  return median(logs) >= limit && logs.filter((log) => log > 0).length >= most
    ? "worse"
    : "cannot tell";
}

const toChange = (log: number): number => Math.exp(log) - 1;

function compare(
  where: Pick<Compared, "workload" | "step" | "reading">,
  blocks: ReadonlyArray<Block>,
): Compared {
  const read = (steps: Steps): number => steps[where.step]?.[where.reading] ?? Number.NaN;
  const margin = margins[where.step === wholeWorkload ? "whole" : "step"][where.reading];
  const old = blocks.flatMap((block) => block.old.map(read));
  const now = blocks.flatMap((block) => block.new.map(read));

  const logs = blocks.map((block) => {
    const [before, after] = [block.old, block.new].map(([one, other]) => read(one) * read(other));

    return before === after ? 0 : Math.log((after ?? 0) / (before ?? 0)) / 2;
  });

  const limit = Math.log1p(margin);

  return {
    ...where,
    ...{ old: median(old), new: median(now), change: toChange(median(logs)) },
    ...{ lowest: toChange(Math.min(...logs)), highest: toChange(Math.max(...logs)), margin },
    lost: logs.filter((log) => log > 0).length,
    below: logs.filter((log) => log < limit).length,
    blocks: logs.length,
    answer: answerOf(logs, limit),
  };
}

function addWhole(steps: Steps): Steps {
  const all = Object.values(steps);

  const whole = (name: Name): number => {
    const values = all.map((reading) => reading[name]);

    return added.has(name) ? values.reduce((sum, value) => sum + value, 0) : Math.max(...values);
  };

  return {
    ...steps,
    [wholeWorkload]: {
      ...{ timeMs: whole("timeMs"), cpuMs: whole("cpuMs") },
      ...{ serverPeakKiB: whole("serverPeakKiB"), tabsPeakKiB: whole("tabsPeakKiB") },
      ...{ serverKeptKiB: whole("serverKeptKiB"), tabsKeptKiB: whole("tabsKeptKiB") },
    },
  };
}

const withWhole = ({ old, new: now }: Block): Block => ({
  old: [addWhole(old[0]), addWhole(old[1])],
  new: [addWhole(now[0]), addWhole(now[1])],
});

const differs = (one: ReadonlySet<string>, other: ReadonlySet<string>): Array<string> => [
  ...one.symmetricDifference(other),
];

function refuse(what: string): never {
  throw new CouldNotRun(`no answer, because the readings are not complete: ${what}`);
}

function requireComplete(measured: Measured, { blocks, steps }: Expected): void {
  const workloads = differs(new Set(measured.keys()), new Set(steps.keys()));

  if (steps.size === 0 || workloads.length > 0) {
    refuse(`the workloads differ from the budget in: ${workloads.join(", ") || "all of them"}`);
  }

  for (const [workload, wanted] of steps) {
    const given = measured.get(workload) ?? [];

    if (given.length !== blocks) {
      refuse(`${workload} has ${given.length} of ${blocks} blocks`);
    }

    for (const round of given.flatMap(({ old, new: now }) => [...old, ...now])) {
      const wrong = differs(new Set(Object.keys(round)), wanted);

      if (wanted.size === 0 || wrong.length > 0) {
        refuse(`the steps of ${workload} differ from the budget in: ${wrong.join(", ")}`);
      }

      for (const [step, { serverKeptKiB, tabsKeptKiB, ...used }] of Object.entries(round)) {
        if (
          !Object.values(used).every((value) => Number.isFinite(value) && value > 0) ||
          ![serverKeptKiB, tabsKeptKiB].every((value) => Number.isFinite(value) && value >= 0)
        ) {
          refuse(`${workload}, ${step} has a reading that cannot be`);
        }
      }
    }
  }
}

/** Answers for each measure and for the run. A run is as bad as its worst measure. */
export function judge(measured: Measured, expected: Expected): Judged {
  requireComplete(measured, expected);

  const compared = [...measured].flatMap(([workload, given]) => {
    const blocks = given.map(withWhole);

    return Object.keys(blocks[0]?.old[0] ?? {}).flatMap((step) =>
      names.map((reading) => compare({ workload, step, reading }, blocks)),
    );
  });

  const has = (answer: Answer) => compared.some((one) => one.answer === answer);

  return {
    answer: has("worse") ? "worse" : has("cannot tell") ? "cannot tell" : "not worse",
    compared,
  };
}
