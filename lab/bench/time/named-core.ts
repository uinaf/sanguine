import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readBuilt, recipes, root } from "../../../tools/built.ts";
import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { run } from "../../../tools/run.ts";
import { codeOf } from "./wasm-code.ts";

const buildLimitMs = 300_000;

await runMain(async () => {
  const [output] = process.argv.slice(2);

  if (output === undefined) {
    throw new CouldNotRun("use: named-core.ts OUTPUT");
  }

  const { entry } = recipes.core;
  const folder = await mkdtemp(join(tmpdir(), "sanguine-named-"));
  const built = join(folder, "core.wasm");

  try {
    const result = await run(
      process.execPath,
      [
        ...[join(root, "tools/pinned.ts"), "blood", "build", entry, "--emit=cdylib"],
        ...["--target=wasm32-unknown-unknown", "--symbols", "-o", built],
      ],
      { cwd: join(root, "blood"), limitMs: buildLimitMs },
    );

    if (!result.ok) {
      throw new CouldNotRun(`the build with names failed: ${result.output}`);
    }

    const named = await readFile(built);

    const digests = [named, await readBuilt("core")].map((bytes) =>
      createHash("sha256").update(codeOf(bytes)).digest("hex"),
    );

    if (new Set(digests).size !== 1) {
      throw new CouldNotRun("the build with names has other code than the core that we ship");
    }

    await writeFile(output, named);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }

  return exit.ok;
});
