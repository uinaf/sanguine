import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { thisCheckout } from "./checkout.ts";
import { CouldNotRun, exit } from "./exit.ts";
import { type Tool, toolEnvironment, toolFolder, tools } from "./toolchain.ts";

const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

type Place = { folder: string; env: Record<string, string> };

export type Ended = { code: number } | { stoppedBy: NodeJS.Signals };

/**
 * A folder for one build, with its own store, object cache and scratch files. A build that finds an
 * older store can link old code (anomalyco/blood#2519) or write another file (anomalyco/blood#3240).
 */
export async function newBuildPlace(parent: string): Promise<Place> {
  const folder = await mkdtemp(join(parent, "sanguine-blood-"));
  const scratch = join(folder, "scratch");

  await mkdir(scratch);

  return {
    folder,
    env: {
      BLOOD_DB: join(folder, "store"),
      BLOOD_OBJ_CACHE: join(folder, "objects"),
      BLOOD_QUERY_V2_COLD: "1",
      TMPDIR: scratch,
    },
  };
}

/** Runs a program, hands a signal on to it, and takes its place away however it ends. */
export async function runProgram(
  file: string,
  args: ReadonlyArray<string>,
  { env, needsPlace }: { env: NodeJS.ProcessEnv; needsPlace: boolean },
): Promise<Ended> {
  const asked: Array<NodeJS.Signals> = [];
  let child: ChildProcess | undefined;
  let place: Place | undefined;

  const stop = (signal: NodeJS.Signals): void => {
    asked.push(signal);
    child?.kill(signal);
  };

  for (const signal of signals) {
    process.on(signal, stop);
  }

  try {
    place = needsPlace ? await newBuildPlace(tmpdir()) : undefined;

    if (asked.length === 0) {
      child = spawn(file, args, { stdio: "inherit", env: { ...env, ...place?.env } });
      await once(child, "exit");
    }
  } finally {
    if (place !== undefined) {
      await rm(place.folder, { recursive: true, force: true, maxRetries: 10 });
    }

    for (const signal of signals) {
      process.off(signal, stop);
    }
  }

  const [stoppedBy] = asked;

  if (stoppedBy !== undefined) {
    return { stoppedBy };
  }

  const code = child?.exitCode ?? undefined;

  if (code === undefined) {
    throw new CouldNotRun(`${file} was ended by ${child?.signalCode}`);
  }

  return { code };
}

/** Ends this process as the program ended, so that Ctrl+C also stops the shell script around it. */
export function endLike(ended: Ended): number {
  if ("code" in ended) {
    return ended.code;
  }

  process.kill(process.pid, ended.stoppedBy);

  return exit.couldNotRun;
}

export function findProgram(root: string, tool: Tool, path: string): string {
  const file = join(toolFolder(root, tool), path);

  if (!existsSync(file)) {
    throw new CouldNotRun(`${tool.name} is not installed. Run: pnpm run setup`);
  }

  return file;
}

function linksCode(args: ReadonlyArray<string>): boolean {
  const [verb = ""] = args;
  const engine = args.lastIndexOf("--engine");
  const usesVm = verb === "test" && engine !== -1 && args[engine + 1] === "vm";

  return !["check", "lint"].includes(verb) && !usesVm;
}

/** Everything but `check`, `lint` and tests in the VM gets a place of its own. */
export async function runBlood(args: ReadonlyArray<string>): Promise<Ended> {
  const { root } = thisCheckout();
  const [ours] = args.join("\n").split("\n--\n");

  if (/^--db(?:=|$)/mu.test(ours ?? "")) {
    throw new CouldNotRun("this command chooses the store of Blood itself. Leave out --db");
  }

  return runProgram(findProgram(root, tools.blood, "blood"), args, {
    env: { ...process.env, BLOOD_DB: undefined, ...toolEnvironment(root) },
    needsPlace: linksCode(args),
  });
}
