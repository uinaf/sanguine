import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { built, loadBuilt } from "../src/load.ts";

test("a parser that was built from other sources is refused", async () => {
  const folder = await mkdtemp(join(tmpdir(), "blood-lint-built-"));

  try {
    await cp(built, folder, { recursive: true });
    await expect(loadBuilt(folder)).resolves.toBeDefined();

    await writeFile(join(folder, "stamp"), "0".repeat(64));
    await expect(loadBuilt(folder)).rejects.toThrow("is older than its sources. Run: vp run");

    await rm(join(folder, "stamp"));
    await expect(loadBuilt(folder)).rejects.toThrow("the Blood parser is not built");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
