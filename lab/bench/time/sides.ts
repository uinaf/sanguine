import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, cp, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { basename, join } from "node:path";

import { parse } from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import { cacheFolder } from "../../../tools/toolchain.ts";
import { run } from "../../guard/run.ts";
import { Round } from "./reading.ts";

const root = join(import.meta.dirname, "../../..");
const bench = "lab/bench";
const buildLimitMs = 300_000;
const roundLimitMs = 120_000;
const own = new Set(["package.json", "node_modules"]);

export type Side = {
  readonly name: "old" | "new";
  readonly revision: string;
  /** The SHA-256 of its `core.wasm`. */
  readonly core: string;
  readonly plant: string | undefined;
  readonly play: (workload: string) => Promise<Round>;
};

async function must(command: string, args: Array<string>, cwd: string): Promise<string> {
  const { ok, output } = await run(command, args, { cwd, limitMs: buildLimitMs });

  if (!ok) {
    throw new CouldNotRun(`${command} ${args.join(" ")} failed: ${output}`);
  }

  return output;
}

export const findRevision = (name: string): Promise<string> =>
  must("git", ["rev-parse", "--verify", "--end-of-options", `${name}^{commit}`], root);

async function putThisBench(folder: string): Promise<void> {
  const theirs = join(folder, bench);

  await access(join(theirs, "package.json")).catch((cause: unknown) => {
    throw new CouldNotRun("this revision is older than the bench, so nothing can run it", {
      cause,
    });
  });

  for (const name of await readdir(theirs)) {
    if (!own.has(name)) {
      await rm(join(theirs, name), { recursive: true });
    }
  }

  for (const name of await readdir(join(root, bench))) {
    if (!own.has(name)) {
      await cp(join(root, bench, name), join(theirs, name), { recursive: true });
    }
  }
}

/** Builds one revision in its own folder, with its own install and without any cache. */
export async function makeSide(
  { name, revision, plant }: Pick<Side, "name" | "revision" | "plant">,
  parent: string,
): Promise<Side> {
  const folder = join(parent, name);
  const archive = join(parent, `${name}.tar`);

  await mkdir(folder);
  await must("git", ["archive", "--output", archive, revision], root);
  await must("tar", ["-xf", archive, "-C", folder], root);
  await putThisBench(folder);

  if (plant !== undefined) {
    await must("git", ["apply", plant], folder);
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

  const core = createHash("sha256")
    .update(await readFile(join(folder, "blood/dist/core.wasm")))
    .digest("hex");

  return {
    ...{ name, revision, core },
    plant: plant === undefined ? undefined : basename(plant),
    play: async (workload) => {
      const { ok, tooSlow, output } = await run(
        process.execPath,
        [join(bench, "time/round.ts"), workload],
        { cwd: folder, limitMs: roundLimitMs },
      );

      if (!ok) {
        throw new CouldNotRun(
          `the ${name} build does not finish "${workload}"${tooSlow ? " in time" : ""}: ${output}`,
        );
      }

      return parse(Round, JSON.parse(output.split("\n").at(-1) ?? ""));
    },
  };
}
