import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

const root = join(import.meta.dirname, "../../..");
const plants = "lab/bench/plants";

test.each(readdirSync(join(root, plants)))("%s still fits the code", (name) => {
  expect(() =>
    execFileSync("git", ["apply", "--check", join(plants, name)], { cwd: root, stdio: "pipe" }),
  ).not.toThrow();
});
