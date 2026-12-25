import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

const main = join(import.meta.dirname, "../src/main.ts");
const core = join(import.meta.dirname, "late-core.ts");

test.for([
  ["throws", 2, "", "too late to be seen"],
  ["differs, then throws", 1, "Seed 1 failed first at step 1", ""],
] as const)("the command ends well only when nothing failed: %s", ([wrong, code, out, err]) => {
  const args = [main, "--core", core, "--sequences", "1", "--jobs", "1"];

  const { status, stdout, stderr } = spawnSync(process.execPath, args, {
    encoding: "utf8",
    env: { ...process.env, BREAK: wrong },
  });

  expect(status).toBe(code);
  expect(stdout).toContain(out);
  expect(stdout).not.toContain("No difference");
  expect(stderr).toContain(err);
});
