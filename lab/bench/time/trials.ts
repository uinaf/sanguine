import { type Answer, type Block, judge, margins, unitsIn } from "./judge.ts";
import { type Blocks, expectedOf, type Noise, unpack } from "./noise.ts";
import type { Name, Reading } from "./reading.ts";

const seed = 28;
const shortStepMs = 30;

export type Random = () => number;

/** Mulberry32, so that every run of the trials gives the same table. */
export function newRandom(start = seed): Random {
  let state = start;

  return () => {
    state = (state + 0x6d_2b_79_f5) | 0;

    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Slower = { workload: string; step: string | undefined; readings: ReadonlyArray<Name> };

export type Plant = {
  what: string;
  margin: number;
  choose: (run: Blocks, pick: <Value>(from: ReadonlyArray<Value>) => Value) => Slower;
};

const shortSteps = (run: Blocks): Array<{ workload: string; step: string }> =>
  [...run].flatMap(([workload, blocks]) =>
    Object.entries(blocks[0]?.old[0] ?? {})
      .filter(([, { timeMs }]) => timeMs < shortStepMs)
      .map(([step]) => ({ workload, step })),
  );

const inWhole =
  (choices: ReadonlyArray<ReadonlyArray<Name>>): Plant["choose"] =>
  (run, pick) => ({ workload: pick([...run.keys()]), step: undefined, readings: pick(choices) });

export const plants: ReadonlyArray<Plant> = [
  {
    what: "Time and CPU of a whole workload",
    margin: margins.whole.timeMs / 100,
    choose: inWhole([["timeMs", "cpuMs"]]),
  },
  {
    what: "Time and CPU of one step under 30 ms",
    margin: margins.step.timeMs / 100,
    choose: (run, pick) => ({ ...pick(shortSteps(run)), readings: ["timeMs", "cpuMs"] }),
  },
  {
    what: "Peak memory of a whole workload",
    margin: margins.whole.serverPeakKiB / 100,
    choose: inWhole([["serverPeakKiB"], ["tabsPeakKiB"]]),
  },
  {
    what: "Kept memory of a whole workload",
    margin: margins.whole.serverKeptKiB / 100,
    choose: inWhole([["serverKeptKiB"], ["tabsKeptKiB"]]),
  },
];

const mirror = ({ old, new: now }: Block): Block => ({ old: now, new: old });

type Pool = [even: Blocks, odd: Blocks];

function newPool(run: Blocks): Pool {
  const side = (parity: number): Blocks =>
    new Map(
      [...run].map(([name, blocks]) => [
        name,
        blocks.map((block, index) => (index % 2 === parity ? block : mirror(block))),
      ]),
    );

  return [side(0), side(1)];
}

function plant(block: Block, { step, readings }: Slower, slowdown: number): Block {
  const slow = (steps: Record<string, Reading>) =>
    Object.fromEntries(
      Object.entries(steps).map(([name, reading]) => {
        const next = { ...reading };

        if (step === undefined || step === name) {
          for (const each of readings) {
            const units = unitsIn(each);

            next[each] = Math.ceil(Math.round(next[each] * units) * (1 + slowdown)) / units;
          }
        }

        return [name, next];
      }),
    );

  return { old: block.old, new: [slow(block.new[0]), slow(block.new[1])] };
}

export type Tally = Record<Answer, number>;

/** Draws whole blocks of one real run, plants a slowdown, and asks the judge, again and again. */
export function tryOut(
  noise: Noise,
  { plant: { choose }, slowdown, trials, blocks }: Trial,
  random: Random,
): Tally {
  const pools = noise.map((run) => newPool(unpack(run)));
  const tally: Tally = { worse: 0, "not worse": 0, "cannot tell": 0 };

  const pick = <Value>(from: ReadonlyArray<Value>): Value => {
    const value = from[Math.floor(random() * from.length)];

    if (value === undefined) {
      throw new Error("there is nothing to draw from");
    }

    return value;
  };

  for (let trial = 0; trial < trials; trial += 1) {
    const pool = pick(pools);
    const [even] = pool;
    const slower = choose(even, pick);
    const length = even.values().next().value?.length ?? 0;
    const drawn = Array.from({ length: blocks }, () => Math.floor(random() * length));

    const measured = new Map(
      [...even.keys()].map((workload) => [
        workload,
        drawn.map((at, index) => {
          const block = pool[index % 2 === 0 ? 0 : 1].get(workload)?.[at];

          if (block === undefined) {
            throw new Error(`a run has no block ${at} of ${workload}`);
          }

          return workload === slower.workload ? plant(block, slower, slowdown) : block;
        }),
      ]),
    );

    tally[judge(measured, expectedOf(measured, blocks)).answer] += 1;
  }

  return tally;
}

export type Trial = { plant: Plant; slowdown: number; trials: number; blocks: number };

export const planted = 0.3;

const percent = (part: number): string => `${Number((part * 100).toFixed(1))}%`;

export function writeTable(noise: Noise, { trials, blocks }: Pick<Trial, "trials" | "blocks">) {
  const row = (what: string, one: Plant, slowdown: number): string => {
    const tally = tryOut(noise, { plant: one, slowdown, trials, blocks }, newRandom());

    return `| ${[
      what,
      percent(slowdown),
      percent(tally["not worse"] / trials),
      percent(tally["cannot tell"] / trials),
      percent(tally.worse / trials),
    ].join(" | ")} |`;
  };

  const [first] = plants;

  return [
    "| Planted | By | Not worse | Cannot tell | Worse |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...(first === undefined ? [] : [row("Nothing", first, 0)]),
    ...plants.flatMap((one) =>
      [one.margin / 2, one.margin, planted].map((slowdown) => row(one.what, one, slowdown)),
    ),
  ].join("\n");
}
