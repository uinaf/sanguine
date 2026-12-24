import { expect, test } from "vite-plus/test";

import { type Block, blocksPerRun, type Compared, judge, wholeWorkload } from "../time/judge.ts";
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

  const blocks = Array.from({ length: blocksPerRun }, (_, index): Block => {
    const oldFirst = index % 2 === 0;
    const [first, second] = [play(!oldFirst), play(oldFirst)];
    const [third, fourth] = [play(oldFirst), play(!oldFirst)];

    return oldFirst
      ? { old: [first, fourth], new: [second, third] }
      : { old: [second, third], new: [first, fourth] };
  });

  return new Map([["edit", blocks]]);
}

const notSame = (compared: ReadonlyArray<Compared>): Array<string> =>
  compared.flatMap(({ step, reading, verdict }) =>
    verdict === "same" ? [] : [`${step}: ${reading} ${verdict}`],
  );

test("a build against itself is the same", () => {
  const { tag, compared } = judge(measure({}));

  expect(tag).toBe("same");
  expect(notSame(compared)).toEqual([]);
});

test("a step that takes 30% longer is worse, with its numbers", () => {
  const { tag, compared } = judge(measure({ change: { timeMs: 1.3 } }));

  expect(tag).toBe("worse");
  expect(notSame(compared)).toEqual([
    "move a card: timeMs worse",
    `${wholeWorkload}: timeMs worse`,
  ]);

  const [time] = compared;

  expect(time?.change).toBeCloseTo(0.3, 1);
  expect([time?.lost, time?.blocks]).toEqual([blocksPerRun, blocksPerRun]);
  expect(time?.visible).toBeLessThan(0.3);
});

test("a step that takes 30% less is better, and that is no failure", () => {
  const { tag, compared } = judge(measure({ change: { cpuMs: 0.7 } }));

  expect(tag).toBe("same");
  expect(notSame(compared)).toEqual([
    "move a card: cpuMs better",
    `${wholeWorkload}: cpuMs better`,
  ]);
});

test("a build that keeps 1% more memory is worse", () => {
  expect(notSame(judge(measure({ change: { serverKeptKiB: 1.01 } })).compared)).toEqual([
    "move a card: serverKeptKiB worse",
  ]);
});

test("a machine that gets slower all the time favours nobody", () => {
  const { tag, compared } = judge(measure({ noise: 0, drift: 0.02 }));

  expect(tag).toBe("same");
  expect(Math.abs(compared[0]?.change ?? 1)).toBeLessThan(0.001);
});

test("one hiccup of the machine does not spoil a run", () => {
  const measured = measure({});
  const [reading] = Object.values(measured.get("edit")?.[4]?.old[0] ?? {});

  Object.assign(reading ?? {}, { timeMs: 10 * usual.timeMs });

  const { tag, compared } = judge(measured);

  expect(tag).toBe("same");
  expect(compared[0]?.lowest).toBeLessThan(-0.5);
  expect(compared[0]?.visible).toBeLessThan(0.2);
});

test("a restless machine gives no verdict, also when the new build is slower", () => {
  for (const change of [{}, { timeMs: 1.3 }]) {
    const judged = judge(measure({ noise: 0.6, change }));

    expect(judged.tag).toBe("restless");
    expect(judged.compared.find(({ step }) => step === wholeWorkload)?.visible).toBeGreaterThan(
      0.25,
    );
  }
});
