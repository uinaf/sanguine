import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { CouldNotRun, exit, runMain } from "../../exit.ts";
import useRunFolder from "../../run-folder.ts";
import { keepNames } from "./names.ts";
import { packAll } from "./pack.ts";
import { keepSizes, measure } from "./sizes.ts";

await runMain(async () => {
  useRunFolder();

  const [target = "", version, ...others] = process.argv.slice(2);

  if (target === "" || others.length > 0 || (target.startsWith("--") && version !== undefined)) {
    throw new CouldNotRun(
      "use: node tools/pack/src/main.ts FOLDER [VERSION], or --accept-sizes, or --accept-names",
    );
  }

  if (target === "--accept-names") {
    await keepNames();

    return exit.ok;
  }

  if (target === "--accept-sizes") {
    const folder = await mkdtemp(join(tmpdir(), "sanguine-sizes-"));

    try {
      await keepSizes(await measure(await packAll(folder)));
    } finally {
      await rm(folder, { recursive: true, force: true });
    }

    return exit.ok;
  }

  for (const { tarball } of await packAll(resolve(target), version)) {
    console.log(tarball);
  }

  return exit.ok;
});
