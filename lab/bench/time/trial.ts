import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { parse } from "valibot";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { Attempt } from "./attempts.ts";
import { requireComplete, usualBlocks } from "./judge.ts";
import { Noise, pack } from "./noise.ts";
import { readExpectedSteps } from "./sides.ts";
import { writeTable } from "./trials.ts";

const file = join(import.meta.dirname, "noise.json");

const usage = `use one of these:
  node lab/bench/time/trial.ts [--trials NUMBER] [--blocks NUMBER]
                                            how often the judge gives each answer
  node lab/bench/time/trial.ts take FILE... take the readings of these self-checks as the noise`;

async function take(files: ReadonlyArray<string>): Promise<number> {
  const noise = await Promise.all(
    files.map(async (name) => {
      const { comparison, machine, blocks, readings, ended } = parse(
        Attempt,
        JSON.parse(await readFile(name, "utf8")),
      );

      if (comparison.old !== comparison.new || comparison.plant !== undefined) {
        throw new CouldNotRun(`${name} compares two different builds, so it is not only noise`);
      }

      if (ended === undefined || ended === "wrong canvas") {
        throw new CouldNotRun(`${name} has no complete readings, because it did not end`);
      }

      const measured = new Map(Object.entries(readings));

      requireComplete(measured, { blocks, steps: await readExpectedSteps(comparison.bench) });

      return pack(measured, { machine, revision: comparison.new });
    }),
  );

  await writeFile(file, `${JSON.stringify(noise)}\n`);

  return exit.ok;
}

await runMain(async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      trials: { type: "string", default: "4000" },
      blocks: { type: "string", default: String(usualBlocks) },
    },
  });

  const [command, ...files] = positionals;

  if (command === "take" && files.length > 0) {
    return take(files);
  }

  const [trials, blocks] = [Number(values.trials), Number(values.blocks)];

  if (
    command !== undefined ||
    ![trials, blocks].every((count) => Number.isSafeInteger(count)) ||
    trials < 1 ||
    blocks < usualBlocks ||
    blocks % 2 !== 0
  ) {
    throw new CouldNotRun(usage);
  }

  console.log(
    writeTable(parse(Noise, JSON.parse(await readFile(file, "utf8"))), { trials, blocks }),
  );

  return exit.ok;
});
