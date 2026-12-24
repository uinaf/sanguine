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

  const run = async (more: Record<string, string>): Promise<number> => {
    const child = spawn(file, args, {
      stdio: "inherit",
      env: { ...process.env, ...toolEnvironment(root), ...more },
    });

    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.on(signal, () => child.kill(signal));
    }

    await once(child, "exit");

    return child.exitCode ?? exit.failed;
  };

  if (name !== "blood" || !linksCode(args)) {
    return run({});
  }

  const store = await mkdtemp(join(tmpdir(), "sanguine-blood-store-"));

  try {
    return await run({ BLOOD_QUERY_V2_COLD: "1", BLOOD_DB: store });
  } finally {
    await rm(store, { recursive: true, force: true });
  }
});
