import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { thisCheckout } from "./checkout.ts";
import { CouldNotRun, exit, runMain } from "./exit.ts";
import { toolEnvironment, toolFolder, tools } from "./toolchain.ts";

const programs = new Map([
  ["blood", { tool: tools.blood, path: "blood" }],
  ["actionlint", { tool: tools.actionlint, path: "actionlint" }],
  ["zizmor", { tool: tools.zizmor, path: "zizmor" }],
]);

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

  const child = spawn(file, args, {
    stdio: "inherit",
    env: { ...process.env, ...toolEnvironment(root) },
  });

  await once(child, "exit");

  return child.exitCode ?? exit.failed;
});
