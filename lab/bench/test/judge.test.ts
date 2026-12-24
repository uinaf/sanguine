import { expect, test } from "vite-plus/test";

import {
  type Block,
  type Expected,
  judge,
  type Judged,
  mostBlocks,
  usualBlocks,
  wholeWorkload,
} from "../time/judge.ts";
import type { Reading, Steps } from "../time/reading.ts";

const usual: Reading = {
  timeMs: 200,
  cpuMs: 300,
  serverPeakKiB: 170_000,
  tabsPeakKiB: 120_000,
  serverKeptKiB: 33_000,
  tabsKeptKiB: 27_000,
};

function newRandom(): () => number {
  let state = 28;

  return () => {
    state = (state * 48_271) % 2_147_483_647;

    return state / 2_147_483_647;
  };
}

type Machine = { noise?: number; drift?: number; change?: Partial<Reading> };

function measure({ noise = 0.05, drift = 0, change = {} }: Machine): Map<string, Array<Block>> {
  const random = newRandom();
  let rounds = 0;

  const play = (isNew: boolean): Steps => {
    const slower = (1 + drift * (rounds += 1)) * (1 + noise * (2 * random() - 1));

    const reading: Reading = {
      ...usual,
      timeMs: usual.timeMs * slower,
      cpuMs: usual.cpuMs * slower,
    };

    const factors = isNew ? change : {};

    return {
      "move a card": {
        timeMs: reading.timeMs * (factors.timeMs ?? 1),
        cpuMs: reading.cpuMs * (factors.cpuMs ?? 1),
        serverPeakKiB: reading.serverPeakKiB * (factors.serverPeakKiB ?? 1),
        tabsPeakKiB: reading.tabsPeakKiB * (factors.tabsPeakKiB ?? 1),
        serverKeptKiB: reading.serverKeptKiB * (factors.serverKeptKiB ?? 1),
        tabsKeptKiB: reading.tabsKeptKiB * (factors.tabsKeptKiB ?? 1),
      },
    };
  };

  const blocks = Array.from({ length: usualBlocks }, (_, index): Block => {
    const oldFirst = index % 2 === 0;
    const [first, second] = [play(!oldFirst), play(oldFirst)];
    const [third, fourth] = [play(oldFirst), play(!oldFirst)];

    return oldFirst
      ? { old: [first, fourth], new: [second, third] }
      : { old: [second, third], new: [first, fourth] };
  });

  return new Map([["edit", blocks]]);
}

const expected: Expected = {
  blocks: usualBlocks,
  steps: new Map([["edit", new Set(["move a card"])]]),
};

const ask = (machine: Machine): Judged => judge(measure(machine), expected);

const others = ({ compared }: Judged): Array<string> =>
  compared.flatMap(({ step, reading, answer }) =>
    answer === "not worse" ? [] : [`${step}: ${reading}: ${answer}`],
  );

test("luck alone gives enough blocks in 2 of 100 runs at most", () => {
  expect([10, 16, 32].map(mostBlocks)).toEqual([9, 13, 23]);
});

test("a build against itself is not worse", () => {
  const judged = ask({});

  expect(judged.answer).toBe("not worse");
  expect(others(judged)).toEqual([]);
});

test("a step that takes 30% longer is worse, with its numbers", () => {
  const judged = ask({ change: { timeMs: 1.3 } });

  expect(judged.answer).toBe("worse");
  expect(others(judged)).toEqual(["move a card: timeMs: worse", `${wholeWorkload}: timeMs: worse`]);

  const [time] = judged.compared;

  expect(time?.change).toBeCloseTo(0.3, 1);
  expect([time?.lost, time?.below, time?.blocks]).toEqual([usualBlocks, 0, usualBlocks]);
});

test("a step that takes 30% less is not worse", () => {
  expect(ask({ change: { cpuMs: 0.7 } }).answer).toBe("not worse");
});

test("memory counts for a step and for the whole workload", () => {
  expect(others(ask({ change: { serverKeptKiB: 1.02 } }))).toEqual([
    "move a card: serverKeptKiB: worse",
    `${wholeWorkload}: serverKeptKiB: worse`,
  ]);
  expect(ask({ change: { serverKeptKiB: 1.005 } }).answer).toBe("not worse");
});

test("a machine that gets slower all the time favours nobody", () => {
  const { answer, compared } = ask({ noise: 0, drift: 0.02 });

  expect(answer).toBe("not worse");
  expect(Math.abs(compared[0]?.change ?? 1)).toBeLessThan(0.001);
});

test("one hiccup of the machine does not spoil a run", () => {
  const measured = measure({});
  const step = measured.get("edit")?.[4]?.old[0]["move a card"];

  Object.assign(step ?? {}, { timeMs: 10 * usual.timeMs });

  const { answer, compared } = judge(measured, expected);

  expect(answer).toBe("not worse");
  expect(compared[0]?.lowest).toBeLessThan(-0.5);
});

test("a restless machine cannot tell", () => {
  expect(ask({ noise: 0.6 }).answer).toBe("cannot tell");
});

const steps = (factor: number): Steps => ({
  "a long step": { ...usual, timeMs: 900 },
  "a short step": { ...usual, timeMs: 100 * factor },
});

const slowerBy = (factors: ReadonlyArray<number>): Map<string, Array<Block>> => {
  return new Map([
    [
      "edit",
      factors.map((factor) => ({
        old: [steps(1), steps(1)],
        new: [steps(factor), steps(factor)],
      })),
    ],
  ]);
};

const twoSteps: Expected = {
  blocks: usualBlocks,
  steps: new Map([["edit", new Set(["a long step", "a short step"])]]),
};

const halfAndHalf = (one: number, other: number): Array<number> =>
  Array.from({ length: usualBlocks }, (_, index) => (index % 2 === 0 ? one : other));

test("a step that loses every block never passes, also when the blocks do not agree", () => {
  const unsure = judge(slowerBy(halfAndHalf(1.11, 1.4)), twoSteps);

  expect(unsure.answer).toBe("cannot tell");
  expect(others(unsure)).toEqual(["a short step: timeMs: cannot tell"]);

  const sure = judge(slowerBy(halfAndHalf(1.26, 1.4)), twoSteps);

  expect(others(sure)).toEqual(["a short step: timeMs: worse"]);
});

test("readings that are not complete give no answer", () => {
  const complete = measure({});
  const [first, ...rest] = complete.get("edit") ?? [];

  if (first === undefined) {
    throw new Error("there is no block");
  }

  const withRound = (round: Steps) =>
    new Map([
      ["edit", [{ ...first, new: [first.new[0], round] satisfies [Steps, Steps] }, ...rest]],
    ]);

  const refused = [
    [new Map(), "the workloads differ from the budget in: edit"],
    [new Map([["edit", rest]]), "edit has 15 of 16 blocks"],
    [withRound({}), "the steps of edit differ from the budget in: move a card"],
    [withRound({ "move a card": { ...usual, timeMs: 0 } }), "edit, move a card has a reading"],
    [withRound({ "move a card": { ...usual, cpuMs: Number.NaN } }), "edit, move a card has a"],
  ] as const;

  for (const [measured, why] of refused) {
    expect(() => judge(measured, expected)).toThrow(why);
  }

  expect(() => judge(new Map(), { blocks: usualBlocks, steps: new Map() })).toThrow("all of them");
});
