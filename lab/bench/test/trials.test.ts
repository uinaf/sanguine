import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { parse } from "valibot";
import { expect, test } from "vite-plus/test";

import { type Block, usualBlocks } from "../time/judge.ts";
import { Noise, pack, unpack } from "../time/noise.ts";
import { newRandom, planted, plants, type Tally, tryOut } from "../time/trials.ts";

const file = join(import.meta.dirname, "../time/noise.json");
const noise = parse(Noise, JSON.parse(await readFile(file, "utf8")));

function ask(plant: (typeof plants)[number], slowdown: number, from = noise): Tally {
  const trials = 200;

  const tally = tryOut(from, { plant, slowdown, trials, blocks: usualBlocks }, newRandom());

  return {
    worse: tally.worse / trials,
    "not worse": tally["not worse"] / trials,
    "cannot tell": tally["cannot tell"] / trials,
  };
}

test("the same build twice is hardly ever unsure, and never worse", { timeout: 60_000 }, () => {
  const [plant] = plants;

  if (plant === undefined) {
    throw new Error("there is no plant");
  }

  const { worse, "not worse": notWorse } = ask(plant, 0);

  expect(worse).toBe(0);
  expect(notWorse).toBeGreaterThan(0.9);
});

test.each(plants)(
  "$what: the margin does not pass, and 30% is found",
  { timeout: 60_000 },
  (plant) => {
    expect(ask(plant, plant.margin)["not worse"]).toBeLessThan(0.03);
    expect(ask(plant, planted).worse).toBeGreaterThan(0.95);
  },
);

const still = ({ old: [first] }: Block): Block => ({ old: [first, first], new: [first, first] });

const withoutNoise = noise.map((run) => {
  return pack(
    new Map([...unpack(run)].map(([workload, blocks]) => [workload, blocks.map(still)])),
    { machine: run.machine, revision: run.revision },
  );
});

test.each(plants)("$what: without noise, the margin is always worse", (plant) => {
  expect(ask(plant, plant.margin, withoutNoise).worse).toBe(1);
  expect(ask(plant, plant.margin / 2, withoutNoise)["not worse"]).toBe(1);
});

const eachBlockAlone = withoutNoise.flatMap((run) => {
  const blocks = unpack(run);
  const { length } = [...blocks.values()][0] ?? [];

  return Array.from({ length }, (_, at) =>
    pack(new Map([...blocks].map(([workload, given]) => [workload, given.slice(at, at + 1)])), {
      machine: run.machine,
      revision: `${run.revision}, block ${at}`,
    }),
  );
});

test.each(plants)("$what: the margin is worse on every single block", (plant) => {
  const random = newRandom();

  const passes = eachBlockAlone.filter((block) => {
    const trial = { plant, slowdown: plant.margin, trials: 10, blocks: usualBlocks };

    return tryOut([block], trial, random).worse < trial.trials;
  });

  expect(eachBlockAlone.length).toBeGreaterThan(noise.length);
  expect(passes.map(({ revision }) => revision)).toEqual([]);
});
