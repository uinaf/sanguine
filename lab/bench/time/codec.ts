import { rmSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { number, object, parse, record, string } from "valibot";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { cacheFolder } from "../../../tools/toolchain.ts";
import { stopEverything } from "../../guard/run.ts";
import { keepAttempt } from "./attempts.ts";
import { type CodecBlock, judgeAll, judgeCodec } from "./codec-judge.ts";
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
import { readArguments, takeTurns } from "./turns.ts";

const usage = `use: node lab/bench/time/codec.ts [REVISION] [--plant PATCH] [--blocks NUMBER]
  REVISION   HEAD when it is missing
  --plant    changes the core first, to see that the check finds it
  --blocks   an even number, ${usualBlocks} or more. More blocks can answer what ${usualBlocks} cannot`;

const Round = object({ us: record(string(), number()), said: string() });
const twice = join(import.meta.dirname, "codec-twice.patch");

async function measure(
  old: Side,
  now: Side,
  blocks: number,
): Promise<Map<string, Array<CodecBlock>>> {
  const measured = new Map<string, Array<CodecBlock>>();
  let expected: string | undefined;

  const play = (side: Side) => async () => {
    const { us, said } = parse(Round, JSON.parse(await side.run("time/codec-round.ts")));

    expected ??= said;

    if (said !== expected) {
      throw new CouldNotRun("the core that does each codec call twice gives other answers");
    }

    return us;
  };

  for (let index = 0; index < blocks; index += 1) {
    const { old: once, new: again } = await takeTurns(play(old), play(now), index % 2 === 0);

    for (const name of Object.keys(once[0])) {
      const read = (us: Record<string, number>) => us[name] ?? Number.NaN;

      const block: CodecBlock = {
        old: [read(once[0]), read(once[1])],
        new: [read(again[0]), read(again[1])],
      };

      measured.set(name, [...(measured.get(name) ?? []), block]);
    }

    console.error(`Block ${index + 1} of ${blocks} is done`);
  }

  return measured;
}

await runMain(async () => {
  const { revisions, plant: patch, blocks } = readArguments(usage);
  const [name = "HEAD", ...rest] = revisions;

  if (rest.length > 0) {
    throw new CouldNotRun(usage);
  }

  await requireCommitted();

  const plant = patch === undefined ? undefined : await readPlant(resolve(patch));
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
    const second = await readPlant(twice);

    const both = {
      ...second,
      content: `${plant?.content ?? ""}${await readFile(twice, "utf8")}`,
    };

    const old = await makeSide({ name: "old", revision, plant }, folders);
    const now = await makeSide({ name: "new", revision, plant: both }, folders);
    const start = performance.now();

    const attempt = await keepAttempt(root, join(cacheFolder(root), "codec"), {
      comparison: {
        ...{ old: revision, new: revision, bench },
        ...(plant === undefined ? null : { plant: plant.digest }),
      },
      ...{ blocks, machine: machineKind(), started: new Date().toISOString() },
    });

    console.error(`Both cores are ready. This is attempt ${attempt.number}`);

    const measured = await measure(old, now, blocks);
    const codecs = [...measured].map(([each, given]) => judgeCodec(each, given));
    const ended = judgeAll(codecs);
    const raw = await attempt.end({ ended, readings: {}, codec: Object.fromEntries(measured) });

    console.log(
      writeCodecReport({
        ...{ codecs, answer: ended, core: old, bench, attempt, raw },
        tookMs: performance.now() - start,
      }),
    );

    return { under: exit.ok, over: exit.promiseBroken, "cannot tell": exit.couldNotRun }[ended];
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
