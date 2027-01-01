import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { thisCheckout } from "./checkout.ts";
import { CouldNotRun, exit, runMain } from "./exit.ts";
import {
  type Dependency,
  findBadLicenses,
  findUnlisted,
  readLicenses,
  readWorkspace,
} from "./license-policy.ts";
import { tools } from "./toolchain.ts";

const run = promisify(execFile);

async function askPnpm(root: string, args: Array<string>): Promise<string> {
  try {
    const { stdout } = await run("pnpm", ["-r", ...args, "--json"], {
      cwd: root,
      maxBuffer: 64 * 1024 * 1024,
    });

    return stdout;
  } catch (error) {
    throw new CouldNotRun(`pnpm -r ${args.join(" ")} failed`, { cause: error });
  }
}

export async function listDependencies(root: string): Promise<Array<Dependency>> {
  const [all, shipped, workspace] = await Promise.all([
    askPnpm(root, ["licenses", "list"]),
    askPnpm(root, ["licenses", "list", "--prod"]),
    askPnpm(root, ["list", "--depth", "0"]),
  ]);

  const dependencies = readLicenses(all, shipped);
  const unlisted = findUnlisted(readWorkspace(workspace), dependencies);

  if (dependencies.length === 0) {
    throw new CouldNotRun("pnpm listed no licenses at all");
  }

  if (unlisted.length > 0) {
    throw new CouldNotRun(`pnpm listed no license for ${unlisted.join(", ")}`);
  }

  return dependencies;
}

if (import.meta.main) {
  await runMain(async () => {
    const packages = await listDependencies(process.argv[2] ?? thisCheckout().root);

    const pinned = Object.values(tools).map(({ name, license }) => ({
      name,
      license,
      shipped: false,
    }));

    const dependencies = [...packages, ...pinned];
    const bad = findBadLicenses(dependencies);

    for (const { name, license, shipped } of bad) {
      console.error(
        `${name} has the license "${license}", which is not on the allow list in tools/license-policy.ts${shipped ? " for something we ship" : ""}. Use another package${shipped ? "" : ", or add an exception with its reason"}`,
      );
    }

    if (bad.length > 0) {
      return exit.failed;
    }

    console.log(`${dependencies.length} dependencies have a license that we allow`);

    return exit.ok;
  });
}
