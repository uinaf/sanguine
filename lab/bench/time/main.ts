import { rmSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { stopEverything } from "../../guard/run.ts";
import { workloads } from "../workloads.ts";
import { type Block, blocksPerRun, judge } from "./judge.ts";
import type { Steps } from "./reading.ts";
import { writeReport } from "./report.ts";
import { findRevision, makeSide, type Side } from "./sides.ts";

const usage = `use: node lab/bench/time/main.ts OLD [NEW] [--plant PATCH] [--raw FILE]
  OLD, NEW   revisions. NEW is HEAD when it is missing
  --plant    changes the new build, to see that the bench finds it
  --raw      also writes every reading to a file`;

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

async function measure(old: Side, now: Side): Promise<Map<string, Array<Block>>> {
  const measured = new Map<string, Array<Block>>(workloads.map(({ name }) => [name, []]));

  for (const { name } of workloads) {
    await playRight(old, name);
    await playRight(now, name);
  }

  for (let index = 0; index < blocksPerRun; index += 1) {
    for (const [name, blocks] of measured) {
      blocks.push(await playBlock(old, now, name, index % 2 === 0));
    }

    console.error(`Block ${index + 1} of ${blocksPerRun} is done`);
  }

  return measured;
}

await runMain(async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { plant: { type: "string" }, raw: { type: "string" } },
  });

  const [oldName, newName = "HEAD", ...rest] = positionals;

  if (oldName === undefined || rest.length > 0) {
    throw new CouldNotRun(usage);
  }

  const revisions = [await findRevision(oldName), await findRevision(newName)] as const;
  const folder = await mkdtemp(join(tmpdir(), "sanguine-time-"));

  const stop = () => {
    stopEverything();
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    process.exit(exit.couldNotRun);
  };

  process.once("SIGINT", stop).once("SIGTERM", stop);

  try {
    const plant = values.plant === undefined ? undefined : resolve(values.plant);
    const old = await makeSide({ name: "old", revision: revisions[0], plant: undefined }, folder);
    const now = await makeSide({ name: "new", revision: revisions[1], plant }, folder);

    console.error("Both builds are ready");

    const start = performance.now();
    const measured = await measure(old, now);

    if (values.raw !== undefined) {
      await writeFile(values.raw, JSON.stringify(Object.fromEntries(measured)));
    }

    const judged = judge(measured);

    console.log(writeReport([old, now], judged, performance.now() - start));

    return { same: exit.ok, worse: exit.promiseBroken, restless: exit.couldNotRun }[judged.tag];
  } catch (error) {
    if (Error.isError(error) && error.name === WrongCanvas.name) {
      console.log(error.message);

      return exit.promiseBroken;
    }

    throw error;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
