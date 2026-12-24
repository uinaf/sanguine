import { cpus } from "node:os";
import { join, resolve } from "node:path";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { cacheFolder } from "../../../tools/toolchain.ts";
import { keepAttempt } from "./attempts.ts";
import { type Measured, readRounds } from "./codec-blocks.ts";
import { doesCount, judgeAll, judgeCodec } from "./codec-judge.ts";
import { writeCodecReport } from "./codec-report.ts";
import { blocksUsage, readCommand, workInFolder } from "./command.ts";
import { machineKind } from "./report.ts";
import {
  findRevision,
  makeSide,
  readPlant,
  requireReady,
  root,
  type Side,
  takeBench,
} from "./sides.ts";

const usage = `use: node lab/bench/time/codec.ts [REVISION] [--plant PATCH] [--blocks NUMBER]
  REVISION   HEAD when it is missing
  --plant    changes the core first, to see that the check finds it
  ${blocksUsage}`;

async function measure(
  side: Side,
  named: string,
  blocks: number,
): Promise<ReadonlyArray<Measured>> {
  const said: Array<string> = [];

  for (let index = 0; index < blocks; index += 1) {
    said.push(await side.run("time/codec-round.ts", named));
    console.error(`Block ${index + 1} of ${blocks} is done`);
  }

  return readRounds(said, blocks);
}

await runMain(async () => {
  const command = readCommand(usage);
  const [name = "HEAD", ...rest] = command.revisions;

  if (rest.length > 0) {
    throw new CouldNotRun(usage);
  }

  await requireReady();

  const plant = command.plant === undefined ? undefined : await readPlant(resolve(command.plant));
  const [revision, bench] = [await findRevision(name), await findRevision("HEAD")];

  return workInFolder("sanguine-codec", async (parent) => {
    const folders = { parent, benchFolder: await takeBench(bench, parent) };
    const side = await makeSide({ name: "new", revision, plant }, folders);
    const named = join(parent, "named-core.wasm");

    await side.run("time/named-core.ts", named);

    const start = performance.now();

    const attempt = await keepAttempt(root, join(cacheFolder(root), "codec"), {
      comparison: {
        ...{ old: revision, new: revision, bench },
        ...(plant === undefined ? null : { plant: plant.digest }),
      },
      ...{ blocks: command.blocks, machine: machineKind(), started: new Date().toISOString() },
    });

    console.error(`The core is ready. This is attempt ${attempt.number}`);

    const measured = await measure(side, named, command.blocks);
    const codecs = measured.map(judgeCodec);
    const answer = doesCount(cpus()) ? judgeAll(codecs) : undefined;
    const ended = answer ?? "does not count";

    const raw = await attempt.end({
      ended,
      readings: {},
      codec: Object.fromEntries(measured.map((one) => [one.edit.name, [...one.blocks]])),
    });

    console.log(
      writeCodecReport({
        ...{ codecs, answer, core: side, bench, attempt, raw },
        tookMs: performance.now() - start,
      }),
    );

    return {
      ...{ under: exit.ok, over: exit.promiseBroken },
      ...{ "cannot tell": exit.couldNotRun, "does not count": exit.couldNotRun },
    }[ended];
  });
});
