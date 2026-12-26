import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { object, parse, record, string, unknown } from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import { cacheFolder } from "../../../tools/toolchain.ts";
import { run } from "../../guard/run.ts";
import { type Expected, wholeWorkload } from "./judge.ts";
import { Round } from "./reading.ts";

export const root = join(import.meta.dirname, "../../..");
const bench = "lab/bench";
const buildLimitMs = 300_000;
const roundLimitMs = 120_000;
const Built = object({ core: string() });

const StepNames = object({ workloads: record(string(), record(string(), unknown())) });

/** A change of the new build only, to see that the bench finds it. */
export type Plant = { name: string; content: string; digest: string };

export type Side = {
  readonly name: "old" | "new";
  readonly revision: string;
  /** The SHA-256 of its `core.wasm`. */
  readonly core: string;
  readonly plant: Plant | undefined;
  readonly play: (workload: string) => Promise<Round>;
};

export async function must(command: string, args: Array<string>, cwd: string): Promise<string> {
  const { ok, output } = await run(command, args, { cwd, limitMs: buildLimitMs });

  if (!ok) {
    throw new CouldNotRun(`${command} ${args.join(" ")} failed: ${output}`);
  }

  return output;
}

export const findRevision = (name: string): Promise<string> =>
  must("git", ["rev-parse", "--verify", "--end-of-options", `${name}^{commit}`], root);

/** The judge must come from a commit, or a report cannot say what judged it. */
export async function requireReady(): Promise<void> {
  await access(join(cacheFolder(root), "toolchain")).catch((cause: unknown) => {
    throw new CouldNotRun("the pinned tools are missing. Run: pnpm run setup", { cause });
  });

  const changed = await must("git", ["status", "--porcelain", "--untracked-files=all"], root);

  if (changed !== "") {
    throw new CouldNotRun(`commit these first, or move them away:\n${changed}`);
  }
}

/** The workloads and steps that the budget of a revision names. The check in CI keeps it true. */
export async function readExpectedSteps(revision: string): Promise<Expected["steps"]> {
  const content = await must("git", ["show", `${revision}:${bench}/budget.json`], root);

  return new Map(
    Object.entries(parse(StepNames, JSON.parse(content)).workloads).map(([name, steps]) => [
      name,
      new Set(Object.keys(steps).filter((step) => step !== wholeWorkload)),
    ]),
  );
}

export async function readPlant(path: string): Promise<Plant> {
  const content = await readFile(path, "utf8").catch((cause: unknown) => {
    throw new CouldNotRun(`cannot read ${path}`, { cause });
  });

  return {
    ...{ name: basename(path), content },
    digest: createHash("sha256").update(content).digest("hex"),
  };
}

async function unpack(revision: string, folder: string): Promise<void> {
  const archive = `${folder}.tar`;

  await mkdir(folder);
  await must("git", ["archive", "--output", archive, revision], root);
  await must("tar", ["-xf", archive, "-C", folder], root);
}

/**
 * Builds one revision in its own folder, with its own install, and never takes an older build. The
 * pinned tools may come from this checkout or from the archives of the user: setup checks them, and
 * their installation is not measured.
 */
export async function makeSide(
  { name, revision, plant }: Pick<Side, "name" | "revision" | "plant">,
  parent: string,
): Promise<Side> {
  const folder = join(parent, name);

  await unpack(revision, folder);

  if (plant !== undefined) {
    const patch = join(parent, "plant.patch");

    await writeFile(patch, plant.content);
    await must("git", ["apply", patch], folder);
  }

  await cp(join(cacheFolder(root), "toolchain"), join(cacheFolder(folder), "toolchain"), {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE,
  });
  await must("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], folder);
  await must("pnpm", ["run", "setup"], folder);
  await must(
    join(folder, "node_modules/.bin/vp"),
    ["run", "--no-cache", "@sanguine.build/blood#build"],
    folder,
  );

  const runScript = async (script: string, ...args: Array<string>): Promise<string> => {
    const { ok, output } = await run(process.execPath, [join(bench, script), ...args], {
      cwd: folder,
      limitMs: roundLimitMs,
    });

    if (!ok) {
      throw new CouldNotRun(
        `the ${name} build does not finish "${[script, ...args].join(" ")}": ${output}`,
      );
    }

    return output.split("\n").at(-1) ?? "";
  };

  return {
    ...{ name, revision, plant },
    ...parse(Built, JSON.parse(await runScript("time/built-core.ts"))),
    play: async (workload) => parse(Round, JSON.parse(await runScript("time/round.ts", workload))),
  };
}
