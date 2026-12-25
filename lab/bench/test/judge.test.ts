import { expect, test } from "vite-plus/test";

import {
  type Block,
  type Expected,
  judge,
  type Judged,
  mostBlocks,
  sameWorkloads,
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

test("a slowdown only in the second workload is worse", () => {
  const calm = measure({}).get("edit") ?? [];
  const slow = measure({ change: { timeMs: 1.3 } }).get("edit") ?? [];
  const steps = new Set(["move a card"]);

  const { answer, compared } = judge(
    new Map([
      ["calm", calm],
      ["slow", slow],
    ]),
    {
      blocks: usualBlocks,
      steps: new Map([
        ["calm", steps],
        ["slow", steps],
      ]),
    },
  );

  expect(answer).toBe("worse");
  expect(compared.flatMap((one) => (one.answer === "worse" ? [one.workload] : []))).toEqual([
    "slow",
    "slow",
  ]);
});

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
  expect(() => judge(new Map([["edit", []]]), { ...expected, blocks: 0 })).toThrow(
    "a run cannot have 0 blocks",
  );
});

const oneEdit = (old: Partial<Reading>, now: Partial<Reading>): Map<string, Array<Block>> => {
  const [before, after] = [old, now].map((part) => ({ "move a card": { ...usual, ...part } }));

  if (before === undefined || after === undefined) {
    throw new Error("there is no round");
  }

  return new Map([
    [
      "edit",
      Array.from({ length: usualBlocks }, () => ({ old: [before, before], new: [after, after] })),
    ],
  ]);
};

const answersFor = (old: Partial<Reading>, now: Partial<Reading>, reading: keyof Reading) =>
  judge(oneEdit(old, now), expected)
    .compared.filter((one) => one.reading === reading)
    .map(({ answer, below }) => [answer, below]);

const [passes, fails] = [
  ["not worse", usualBlocks],
  ["worse", 0],
];

const nanosecond = 0.000001;
const byte = 1 / 1024;

test.each([
  { reading: "timeMs", old: 100, whole: 110, step: 125, least: nanosecond },
  { reading: "cpuMs", old: 0.3, whole: 0.33, step: 0.375, least: nanosecond },
  { reading: "serverPeakKiB", old: 160_000, whole: 176_000, step: 200_000, least: byte },
  { reading: "tabsPeakKiB", old: 120_000, whole: 132_000, step: 150_000, least: byte },
  { reading: "serverKeptKiB", old: 33_000, whole: 33_330, step: 33_330, least: byte },
  { reading: "tabsKeptKiB", old: 27_000, whole: 27_270, step: 27_270, least: byte },
] as const)("the margin itself is worse, for $reading", ({ reading, old, whole, step, least }) => {
  const ask = (now: number) => answersFor({ [reading]: old }, { [reading]: now }, reading);
  const [atWhole, atStep] = [ask(whole), ask(step)];

  expect(atWhole[1]).toEqual(fails);
  expect(ask(whole - least)[1]).toEqual(passes);
  expect(ask(whole + least)[1]).toEqual(fails);
  expect(atStep[0]).toEqual(fails);
  expect(ask(step - least)[0]).toEqual(passes);
  expect(ask(step + least)[0]).toEqual(fails);
});

const oneStep = (timeMs: number): Steps => ({ "move a card": { ...usual, timeMs } });

const withMiddle = (middle: number) =>
  judge(
    new Map([
      [
        "edit",
        Array.from({ length: usualBlocks }, (_, index): Block => {
          const now = oneStep(index < 7 ? 101 : index < 9 ? middle : 130);

          return { old: [oneStep(100), oneStep(100)], new: [now, now] };
        }),
      ],
    ]),
    expected,
  ).compared.find(({ step, reading }) => step === wholeWorkload && reading === "timeMs")?.answer;

test("the middle blocks decide exactly at the margin too", () => {
  expect(withMiddle(110)).toBe("worse");
  expect(withMiddle(110 - nanosecond)).toBe("cannot tell");
});

const stepsOf = (workloads: Record<string, Array<string>>): Expected["steps"] =>
  new Map(Object.entries(workloads).map(([name, all]) => [name, new Set(all)]));

test("only a workload with the same steps in both revisions is compared", () => {
  const old = stepsOf({ edit: ["create", "move"], open: ["start"], gone: ["stop"] });
  const now = stepsOf({ edit: ["create", "delete"], open: ["start"], batch: ["send"] });

  expect(sameWorkloads(old, now)).toEqual({
    steps: stepsOf({ open: ["start"] }),
    leftOut: ["edit", "gone", "batch"],
  });
});
