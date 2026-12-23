import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { CouldNotRun, exit, runMain } from "../../tools/exit.ts";
import { type Break, buildCore, readBreak, readBreaks, testCore, tryBreak } from "./breaks.ts";

async function buildAll(breaks: Array<Break>, folder: string): Promise<number> {
  for (const { name, patch } of breaks) {
    const problem = await buildCore(patch, join(folder, `${name}.wasm`));

    if (problem !== undefined) {
      throw new CouldNotRun(`${name}: ${problem}`);
    }

    console.log(`built ${name}`);
  }

  return exit.ok;
}

async function requireGoodCore(core: string): Promise<void> {
  const problem = await buildCore(undefined, core);

  if (problem !== undefined) {
    throw new CouldNotRun(problem);
  }

  const failures = await testCore(core);

  if (!Array.isArray(failures) || failures.length > 0) {
    throw new CouldNotRun("the tests must pass on the unbroken core first");
  }
}

async function tryAll(breaks: Array<Break>, folder: string): Promise<number> {
  const seen = { caught: 0, survived: 0, "could not run": 0 };

  await requireGoodCore(join(folder, "good.wasm"));

  for (const planted of breaks) {
    const verdict = await tryBreak(planted, join(folder, `${planted.name}.wasm`));

    seen[verdict.tag] += 1;
    console.log(
      `${verdict.tag}: ${planted.name}${verdict.tag === "caught" ? "" : `\n  ${verdict.why}`}`,
    );
  }

  console.log(
    `Breaks: ${breaks.length}. Caught: ${seen.caught}. Survived: ${seen.survived}. Could not run: ${seen["could not run"]}`,
  );

  if (seen["could not run"] > 0) {
    return exit.couldNotRun;
  }

  return seen.survived > 0 ? exit.failed : exit.ok;
}

await runMain(async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { build: { type: "string" } },
  });

  const breaks =
    positionals.length === 0
      ? (await readBreaks()).filter(({ isInCore }) => isInCore)
      : await Promise.all(positionals.map(readBreak));

  if (breaks.length === 0) {
    throw new CouldNotRun("there are no breaks");
  }

  if (values.build !== undefined) {
    return buildAll(breaks, resolve(values.build));
  }

  const folder = await mkdtemp(join(tmpdir(), "sanguine-cores-"));

  try {
    return await tryAll(breaks, folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
