import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { thisCheckout } from "./checkout.ts";
import { CouldNotRun, exit, runMain } from "./exit.ts";
import { toolEnvironment, toolFolder, tools } from "./toolchain.ts";

const programs = new Map([
  ["blood", { tool: tools.blood, path: "blood" }],
  ["actionlint", { tool: tools.actionlint, path: "actionlint" }],
  ["zizmor", { tool: tools.zizmor, path: "zizmor" }],
]);

function linksCode(args: Array<string>): boolean {
  const [verb = ""] = args;
  const engine = args.lastIndexOf("--engine");
  const usesVm = verb === "test" && engine !== -1 && args[engine + 1] === "vm";

  return !["check", "lint"].includes(verb) && !usesVm;
}

type Ended = { code: number } | { stoppedBy: NodeJS.Signals };

async function run(file: string, args: Array<string>, env: NodeJS.ProcessEnv): Promise<Ended> {
  const child = spawn(file, args, { stdio: "inherit", env });
  let stoppedBy: NodeJS.Signals | undefined;

  const stop = (signal: NodeJS.Signals): void => {
    stoppedBy = signal;
    child.kill(signal);
  };

  process.on("SIGINT", stop).on("SIGTERM", stop);
  await once(child, "exit");
  process.off("SIGINT", stop).off("SIGTERM", stop);

  if (stoppedBy !== undefined) {
    return { stoppedBy };
  }

  if (child.exitCode === null) {
    throw new CouldNotRun(`${file} was ended by ${child.signalCode}`);
  }

  return { code: child.exitCode };
}

async function runWithNewStore(
  file: string,
  args: Array<string>,
  env: NodeJS.ProcessEnv,
): Promise<Ended> {
  const store = await mkdtemp(join(tmpdir(), "sanguine-blood-store-"));

  try {
    return await run(file, args, { ...env, BLOOD_QUERY_V2_COLD: "1", BLOOD_DB: store });
  } finally {
    await rm(store, { recursive: true, force: true });
  }
}

await runMain(async () => {
  const [name = "", ...args] = process.argv.slice(2);
  const { root } = thisCheckout();
  const program = programs.get(name);

  if (program === undefined) {
    throw new CouldNotRun(`unknown tool "${name}". Use ${[...programs.keys()].join(", ")}`);
  }

  const file = join(toolFolder(root, program.tool), program.path);

  if (!existsSync(file)) {
    throw new CouldNotRun(`${name} is not installed. Run: pnpm run setup`);
  }

  const start = name === "blood" && linksCode(args) ? runWithNewStore : run;
  const ended = await start(file, args, { ...process.env, ...toolEnvironment(root) });

  if ("code" in ended) {
    return ended.code;
  }

  process.kill(process.pid, ended.stoppedBy);

  return exit.couldNotRun;
});
