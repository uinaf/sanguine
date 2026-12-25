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

/** How much more a build may use, in percent. The margin itself is too much. */
export const margins = {
  whole: {
    ...{ timeMs: 10, cpuMs: 10 },
    ...{ serverPeakKiB: 10, tabsPeakKiB: 10, serverKeptKiB: 1, tabsKeptKiB: 1 },
  },
  step: {
    ...{ timeMs: 25, cpuMs: 25 },
    ...{ serverPeakKiB: 25, tabsPeakKiB: 25, serverKeptKiB: 1, tabsKeptKiB: 1 },
  },
} as const satisfies Record<string, Record<Name, number>>;

const nanosecondsPerMs = 1_000_000;
const bytesPerKiB = 1024;

const unitsIn = (reading: Name): number => (added.has(reading) ? nanosecondsPerMs : bytesPerKiB);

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
  /** In percent. */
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

type Pair = { old: bigint; new: bigint };

const same: Pair = { old: 1n, new: 1n };

function pairOf(old: ReadonlyArray<number>, now: ReadonlyArray<number>): Pair {
  const [before, after] = [old, now].map((rounds) =>
    rounds.reduce((product, value) => product * BigInt(value), 1n),
  );

  return before === after ? same : { old: before ?? 0n, new: after ?? 0n };
}

const multiply = (one: Pair, other: Pair): Pair => ({
  old: one.old * other.old,
  new: one.new * other.new,
});

const reaches = (pair: Pair, percent: number, rounds: number): boolean =>
  pair.new * 100n ** BigInt(rounds) >= pair.old * BigInt(100 + percent) ** BigInt(rounds);

function middleOf(pairs: ReadonlyArray<Pair>): Pair {
  const sorted = pairs.toSorted((one, other) => {
    const [left, right] = [one.new * other.old, other.new * one.old];

    return left < right ? -1 : left > right ? 1 : 0;
  });

  const middle = sorted.length / 2;

  return multiply(sorted[Math.ceil(middle) - 1] ?? same, sorted[Math.floor(middle)] ?? same);
}

const toChange = (log: number): number => Math.exp(log) - 1;

function compare(
  where: Pick<Compared, "workload" | "step" | "reading">,
  blocks: ReadonlyArray<Block>,
): Compared {
  const { reading, step } = where;
  const scale = unitsIn(reading);
  const read = (steps: Steps): number => Math.round((steps[step]?.[reading] ?? 0) * scale);
  const margin = margins[step === wholeWorkload ? "whole" : "step"][reading];
  const old = blocks.map((block) => block.old.map(read));
  const now = blocks.map((block) => block.new.map(read));
  const pairs = old.map((rounds, index) => pairOf(rounds, now[index] ?? []));
  const logs = pairs.map((pair) => Math.log(Number(pair.new) / Number(pair.old)) / 2);
  const most = mostBlocks(blocks.length);
  const lost = pairs.filter((pair) => pair.new > pair.old).length;
  const below = pairs.filter((pair) => !reaches(pair, margin, 2)).length;

  return {
    ...where,
    ...{ old: median(old.flat()) / scale, new: median(now.flat()) / scale },
    ...{ change: toChange(median(logs)), margin },
    ...{ lowest: toChange(Math.min(...logs)), highest: toChange(Math.max(...logs)) },
    ...{ lost, below, blocks: blocks.length },
    answer:
      below >= most
        ? "not worse"
        : lost >= most && reaches(middleOf(pairs), margin, 4)
          ? "worse"
          : "cannot tell",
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

/** Each revision runs its own bench, so only a workload with the same steps in both compares. */
export function sameWorkloads(
  old: Expected["steps"],
  now: Expected["steps"],
): { steps: Expected["steps"]; leftOut: Array<string> } {
  const none: ReadonlySet<string> = new Set();
  const names = [...new Set([...old.keys(), ...now.keys()])];

  const isSame = (name: string): boolean =>
    differs(old.get(name) ?? none, now.get(name) ?? none).length === 0;

  return {
    steps: new Map([...now].filter(([name]) => isSame(name))),
    leftOut: names.filter((name) => !isSame(name)),
  };
}

function refuse(what: string): never {
  throw new CouldNotRun(`no answer, because the readings are not complete: ${what}`);
}

/** Refuses readings that miss anything of what a complete run holds. */
export function requireComplete(measured: Measured, { blocks, steps }: Expected): void {
  if (!Number.isSafeInteger(blocks) || blocks < 1) {
    refuse(`a run cannot have ${blocks} blocks`);
  }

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
