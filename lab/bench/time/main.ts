import { join, resolve } from "node:path";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import useRunFolder from "../../../tools/run-folder.ts";
import { cacheFolder } from "../../../tools/toolchain.ts";
import { type Attempt, keepAttempt } from "./attempts.ts";
import { blocksUsage, readCommand, workInFolder } from "./command.ts";
import { type Block, judge, sameWorkloads } from "./judge.ts";
import { requireSameMeasures } from "./measures.ts";
import type { Steps } from "./reading.ts";
import { machineKind, writeReport } from "./report.ts";
import {
  findRevision,
  makeSide,
  readExpectedSteps,
  readPlant,
  requireReady,
  root,
  type Side,
} from "./sides.ts";

const usage = `use: node lab/bench/time/main.ts OLD [NEW] [--plant PATCH] [--blocks NUMBER]
  OLD, NEW   revisions. NEW is HEAD when it is missing
  --plant    changes the new build, to see that the bench finds it
  ${blocksUsage}`;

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

await runMain(async () => {
  useRunFolder();

  const { revisions, blocks, ...command } = readCommand(usage);
  const [oldName, newName = "HEAD", ...rest] = revisions;

  if (oldName === undefined || rest.length > 0) {
    throw new CouldNotRun(usage);
  }

  await requireReady();

  const plant = command.plant === undefined ? undefined : await readPlant(resolve(command.plant));

  const comparison = {
    ...{ old: await findRevision(oldName), new: await findRevision(newName) },
    judge: await findRevision("HEAD"),
    ...(plant === undefined ? null : { plant: plant.digest }),
  };

  await requireSameMeasures(root, comparison.old, comparison.new);

  const { steps, leftOut } = sameWorkloads(
    await readExpectedSteps(comparison.old),
    await readExpectedSteps(comparison.new),
  );

  if (steps.size === 0) {
    throw new CouldNotRun("no workload has the same steps in both revisions");
  }

  return workInFolder("sanguine-time", async (parent) => {
    const old = await makeSide({ name: "old", revision: comparison.old, plant: undefined }, parent);

    const now = await makeSide({ name: "new", revision: comparison.new, plant }, parent);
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
          ...{ sides: [old, now], judge: comparison.judge, leftOut, blocks, judged, attempt, raw },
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
  });
});
