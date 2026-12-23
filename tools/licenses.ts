import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { thisCheckout } from "./checkout.ts";
import { CouldNotRun, exit, runMain } from "./exit.ts";
import { type Dependency, findBadLicenses, readPnpmLicenses } from "./license-policy.ts";
import { tools } from "./toolchain.ts";

const run = promisify(execFile);

async function listPackages(root: string): Promise<Array<Dependency>> {
  try {
    const { stdout } = await run("pnpm", ["licenses", "list", "--json"], {
      cwd: root,
      maxBuffer: 64 * 1024 * 1024,
    });

    return readPnpmLicenses(stdout);
  } catch (error) {
    throw new CouldNotRun("could not list the licenses of the installed packages", {
      cause: error,
    });
  }
}

await runMain(async () => {
  const packages = await listPackages(thisCheckout().root);
  const pinned = Object.values(tools).map(({ name, license }) => ({ name, license }));
  const dependencies = [...packages, ...pinned];
  const bad = findBadLicenses(dependencies);

  for (const { name, license } of bad) {
    console.error(
      `${name} has the license "${license}", which is not on the allow list in tools/license-policy.ts. Use another package, or add an exception with its reason`,
    );
  }

  if (bad.length > 0) {
    return exit.failed;
  }

  console.log(`${dependencies.length} dependencies have a license that we allow`);

  return exit.ok;
});
