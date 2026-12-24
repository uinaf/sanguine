import { rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { number, object, parse, record, string, tuple } from "valibot";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { cacheFolder } from "../../../tools/toolchain.ts";
import { stopEverything } from "../../guard/run.ts";
import { keepAttempt } from "./attempts.ts";
import { type CodecBlock, doesCount, judgeAll, judgeCodec } from "./codec-judge.ts";
import { writeCodecReport } from "./codec-report.ts";
import { usualBlocks } from "./judge.ts";
import { machineKind } from "./report.ts";
import {
  findRevision,
  makeSide,
  readPlant,
  requireCommitted,
  root,
  type Side,
  takeBench,
} from "./sides.ts";

const usage = `use: node lab/bench/time/codec.ts [REVISION] [--plant PATCH] [--blocks NUMBER]
  REVISION   HEAD when it is missing
  --plant    changes the core first, to see that the check finds it
  --blocks   an even number, ${usualBlocks} or more. More blocks can answer what ${usualBlocks} cannot`;

const Pair = tuple([number(), number()]);
const Round = record(string(), object({ once: Pair, twice: Pair }));
const twicePatch = join(import.meta.dirname, "codec-twice.patch");

async function measure(
  once: Side,
  twice: Side,
  blocks: number,
): Promise<Map<string, Array<CodecBlock>>> {
  const measured = new Map<string, Array<CodecBlock>>();

  for (let index = 0; index < blocks; index += 1) {
    const order = index % 2 === 0 ? "once-first" : "twice-first";
    const said = await once.run("time/codec-round.ts", once.coreFile, twice.coreFile, order);

    for (const [name, block] of Object.entries(parse(Round, JSON.parse(said)))) {
      measured.set(name, [...(measured.get(name) ?? []), block]);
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

  const [name = "HEAD", ...rest] = positionals;
  const blocks = readBlocks(values.blocks);

  if (rest.length > 0) {
    throw new CouldNotRun(usage);
  }

  await requireCommitted();

  const plant = values.plant === undefined ? undefined : await readPlant(resolve(values.plant));
  const [revision, bench] = [await findRevision(name), await findRevision("HEAD")];
  const parent = await mkdtemp(join(tmpdir(), "sanguine-codec-"));

  const stop = () => {
    stopEverything();
    rmSync(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    process.exit(exit.couldNotRun);
  };

  process.once("SIGINT", stop).once("SIGTERM", stop);

  try {
    const folders = { parent, benchFolder: await takeBench(bench, parent) };
    const second = await readPlant(twicePatch);
    const both = { ...second, content: `${plant?.content ?? ""}${second.content}` };

    const once = await makeSide({ name: "old", revision, plant }, folders);
    const twice = await makeSide({ name: "new", revision, plant: both }, folders);
    const start = performance.now();

    const attempt = await keepAttempt(root, join(cacheFolder(root), "codec"), {
      comparison: {
        ...{ old: revision, new: revision, bench },
        ...(plant === undefined ? null : { plant: plant.digest }),
      },
      ...{ blocks, machine: machineKind(), started: new Date().toISOString() },
    });

    console.error(`Both cores are ready. This is attempt ${attempt.number}`);

    const measured = await measure(once, twice, blocks);
    const codecs = [...measured].map(([each, given]) => judgeCodec(each, given));
    const answer = doesCount(cpus()) ? judgeAll(codecs) : undefined;
    const ended = answer ?? "does not count";
    const raw = await attempt.end({ ended, readings: {}, codec: Object.fromEntries(measured) });

    console.log(
      writeCodecReport({
        ...{ codecs, answer, core: once, bench, attempt, raw },
        tookMs: performance.now() - start,
      }),
    );

    return {
      ...{ under: exit.ok, over: exit.promiseBroken },
      ...{ "cannot tell": exit.couldNotRun, "does not count": exit.couldNotRun },
    }[ended];
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
