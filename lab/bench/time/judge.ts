import type { Name, Steps } from "./reading.ts";

export const blocksPerRun = 10;
export const wholeWorkload = "the whole workload";

const standardErrors = 5;
const errorsToSeeIt = 2;
const share = 0.8;
const mostRestless = 0.25;

const margins: Record<Name, number> = {
  timeMs: 0.1,
  cpuMs: 0.1,
  serverPeakKiB: 0.05,
  tabsPeakKiB: 0.05,
  serverKeptKiB: 0.005,
  tabsKeptKiB: 0.005,
};

const added: ReadonlyArray<Name> = ["timeMs", "cpuMs"];

const names: ReadonlyArray<Name> = [
  ...added,
  "serverPeakKiB",
  "tabsPeakKiB",
  "serverKeptKiB",
  "tabsKeptKiB",
];

/** Two rounds of each build, taken as old, new, new, old or the other way round. */
export type Block = { old: readonly [Steps, Steps]; new: readonly [Steps, Steps] };

export type Compared = {
  workload: string;
  step: string;
  reading: Name;
  /** Medians of all rounds. */
  old: number;
  new: number;
  /** New against old, where 0.1 is 10% more: the median of the blocks, the best and the worst. */
  change: number;
  lowest: number;
  highest: number;
  lost: number;
  blocks: number;
  /** The smallest slowdown that a run like this one finds in about 19 of 20 cases. */
  visible: number;
  verdict: "same" | "worse" | "better";
};

export type Judged =
  | { tag: "same" | "worse"; compared: Array<Compared> }
  | { tag: "restless"; compared: Array<Compared>; restless: Array<Compared> };

export function median(values: ReadonlyArray<number>): number {
  const sorted = values.toSorted((one, other) => one - other);
  const middle = sorted.length / 2;

  return (
    ((sorted[Math.ceil(middle) - 1] ?? Number.NaN) + (sorted[Math.floor(middle)] ?? Number.NaN)) / 2
  );
}

const forTheMedian = 1.2533;
const forTheMovedEnds = 0.8;

function errorOfMedian(values: ReadonlyArray<number>): number {
  const sorted = values.toSorted((one, other) => one - other);
  const [lowest = 0, highest = 0] = [sorted[1], sorted.at(-2)];
  const kept = sorted.map((value) => Math.min(highest, Math.max(lowest, value)));
  const mean = kept.reduce((sum, value) => sum + value, 0) / kept.length;
  const squares = kept.reduce((sum, value) => sum + (value - mean) ** 2, 0);

  return (forTheMedian / forTheMovedEnds) * Math.sqrt(squares / (kept.length - 1) / kept.length);
}

const toChange = (log: number): number => Math.exp(log) - 1;

function compare(
  where: Pick<Compared, "workload" | "step" | "reading">,
  blocks: ReadonlyArray<Block>,
): Compared {
  const read = (steps: Steps): number => {
    const value = steps[where.step]?.[where.reading];

    if (value === undefined) {
      throw new Error(`a round has no "${where.step}"`);
    }

    return value;
  };

  const old = blocks.flatMap((block) => block.old.map(read));
  const now = blocks.flatMap((block) => block.new.map(read));

  const logs = blocks.map((block) => {
    const [before, after] = [block.old, block.new].map(([one, other]) => read(one) * read(other));

    return before === after ? 0 : Math.log((after ?? 0) / (before ?? 0)) / 2;
  });

  const change = median(logs);
  const error = errorOfMedian(logs);
  const limit = Math.max(Math.log1p(margins[where.reading]), standardErrors * error);
  const lost = logs.filter((log) => log > 0).length;
  const won = logs.filter((log) => log < 0).length;
  const most = share * logs.length;

  return {
    ...where,
    ...{ old: median(old), new: median(now), change: toChange(change) },
    ...{ lowest: toChange(Math.min(...logs)), highest: toChange(Math.max(...logs)) },
    ...{ lost, blocks: logs.length, visible: toChange(limit + errorsToSeeIt * error) },
    verdict:
      change >= limit && lost >= most
        ? "worse"
        : change <= -limit && won >= most
          ? "better"
          : "same",
  };
}

function addWhole(steps: Steps): Steps {
  const all = Object.values(steps);

  const sum = (name: Name): number => all.reduce((total, reading) => total + reading[name], 0);

  return {
    ...steps,
    [wholeWorkload]: {
      ...{ timeMs: sum("timeMs"), cpuMs: sum("cpuMs") },
      ...{ serverPeakKiB: 0, tabsPeakKiB: 0, serverKeptKiB: 0, tabsKeptKiB: 0 },
    },
  };
}

const withWhole = ({ old, new: now }: Block): Block => ({
  old: [addWhole(old[0]), addWhole(old[1])],
  new: [addWhole(now[0]), addWhole(now[1])],
});

/** Works out the verdict of a run from its own noise. */
export function judge(measured: ReadonlyMap<string, ReadonlyArray<Block>>): Judged {
  const compared = [...measured].flatMap(([workload, given]) => {
    const blocks = given.map(withWhole);

    return Object.keys(blocks[0]?.old[0] ?? {}).flatMap((step) =>
      (step === wholeWorkload ? added : names).map((reading) =>
        compare({ workload, step, reading }, blocks),
      ),
    );
  });

  const restless = compared.filter(
    ({ step, visible }) => step === wholeWorkload && visible > mostRestless,
  );

  return restless.length > 0
    ? { tag: "restless", compared, restless }
    : { tag: compared.some(({ verdict }) => verdict === "worse") ? "worse" : "same", compared };
}
