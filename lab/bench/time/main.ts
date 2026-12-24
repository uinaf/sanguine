import { rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { cacheFolder } from "../../../tools/toolchain.ts";
import { stopEverything } from "../../guard/run.ts";
import { type Attempt, keepAttempt } from "./attempts.ts";
import { type Block, judge, usualBlocks } from "./judge.ts";
import type { Steps } from "./reading.ts";
import { machineKind, writeReport } from "./report.ts";
import {
  findRevision,
  makeSide,
  readExpectedSteps,
  readPlant,
  requireCommitted,
  root,
  type Side,
  takeBench,
} from "./sides.ts";

const usage = `use: node lab/bench/time/main.ts OLD [NEW] [--plant PATCH] [--blocks NUMBER]
  OLD, NEW   revisions. NEW is HEAD when it is missing
  --plant    changes the new build, to see that the bench finds it
  --blocks   an even number, ${usualBlocks} or more. More blocks can answer what ${usualBlocks} cannot`;

class WrongCanvas extends Error {
  override readonly name = "WrongCanvas";
}

async function playRight(side: Side, workload: string): Promise<Steps> {
  const round = await side.play(workload);

  if (round.tag === "right") {
    return round.readings;
  }

  const why = `the ${side.name} build shows a wrong canvas in ${round.where}, so there are no numbers\n  expected ${round.expected}\n  got ${round.got}`;

  throw side.name === "new" ? new WrongCanvas(why) : new CouldNotRun(why);
}

async function playBlock(
  old: Side,
  now: Side,
  workload: string,
  oldFirst: boolean,
): Promise<Block> {
  const [outer, inner] = oldFirst ? [old, now] : [now, old];
  const first = await playRight(outer, workload);
  const second = await playRight(inner, workload);
  const third = await playRight(inner, workload);
  const fourth = await playRight(outer, workload);

  return oldFirst
    ? { old: [first, fourth], new: [second, third] }
    : { old: [second, third], new: [first, fourth] };
}

type Measuring = { old: Side; new: Side; workloads: ReadonlyArray<string>; blocks: number };

async function measure({
  old,
  new: now,
  workloads,
  blocks,
}: Measuring): Promise<Map<string, Array<Block>>> {
  const measured = new Map<string, Array<Block>>(workloads.map((name) => [name, []]));

  for (const name of workloads) {
    await playRight(old, name);
    await playRight(now, name);
  }

  for (let index = 0; index < blocks; index += 1) {
    for (const [name, done] of measured) {
      done.push(await playBlock(old, now, name, index % 2 === 0));
    }

    console.error(`Block ${index + 1} of ${blocks} is done`);
  }

  return measured;
}

function readBlocks(given: string | undefined): number {
  const blocks = given === undefined ? usualBlocks : Number(given);

  if (!Number.isSafeInteger(blocks) || blocks < usualBlocks || blocks % 2 !== 0) {
    throw new CouldNotRun(usage);
  }

  return blocks;
}

await runMain(async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { plant: { type: "string" }, blocks: { type: "string" } },
  });

  const [oldName, newName = "HEAD", ...rest] = positionals;

  if (oldName === undefined || rest.length > 0) {
    throw new CouldNotRun(usage);
  }

  const blocks = readBlocks(values.blocks);

  await requireCommitted();

  const plant = values.plant === undefined ? undefined : await readPlant(resolve(values.plant));
  const bench = await findRevision("HEAD");
  const steps = await readExpectedSteps(bench);

  const comparison = {
    ...{ old: await findRevision(oldName), new: await findRevision(newName), bench },
    ...(plant === undefined ? null : { plant: plant.digest }),
  };

  const parent = await mkdtemp(join(tmpdir(), "sanguine-time-"));

  const stop = () => {
    stopEverything();
    rmSync(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    process.exit(exit.couldNotRun);
  };

  process.once("SIGINT", stop).once("SIGTERM", stop);

  try {
    const folders = { parent, benchFolder: await takeBench(bench, parent) };

    const old = await makeSide(
      { name: "old", revision: comparison.old, plant: undefined },
      folders,
    );

    const now = await makeSide({ name: "new", revision: comparison.new, plant }, folders);
    const start = performance.now();

    const about: Omit<Attempt, "ended" | "readings"> = {
      ...{ comparison, blocks, machine: machineKind(), started: new Date().toISOString() },
    };

    const attempt = await keepAttempt(root, join(cacheFolder(root), "time"), about);

    console.error(`Both builds are ready. This is attempt ${attempt.number}`);

    try {
      const measured = await measure({ old, new: now, workloads: [...steps.keys()], blocks });
      const judged = judge(measured, { blocks, steps });

      const raw = await attempt.end({
        ended: judged.answer,
        readings: Object.fromEntries(measured),
      });

      console.log(
        writeReport({
          ...{ sides: [old, now], bench, blocks, judged, attempt, raw },
          tookMs: performance.now() - start,
        }),
      );

      return {
        ...{ "not worse": exit.ok, worse: exit.promiseBroken },
        "cannot tell": exit.couldNotRun,
      }[judged.answer];
    } catch (error) {
      if (Error.isError(error) && error.name === WrongCanvas.name) {
        await attempt.end({ ended: "wrong canvas", readings: {} });
        console.log(error.message);

        return exit.promiseBroken;
      }

      throw error;
    }
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
