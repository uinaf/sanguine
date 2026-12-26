import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, expect, test } from "vite-plus/test";

import { CouldNotRun } from "../../../tools/exit.ts";
import { requireSameMeasures } from "../time/measures.ts";

let root = "";

const git = (...args: Array<string>): string =>
  execFileSync(
    "git",
    ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd: root, encoding: "utf8" },
  ).trim();

function commit(): string {
  git("add", "-A");
  git("commit", "--quiet", "--allow-empty", "--message", "a commit");

  return git("rev-parse", "HEAD");
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-measures-"));
  git("init", "--quiet");
  await mkdir(join(root, "lab/bench"), { recursive: true });
});

afterAll(() => rm(root, { recursive: true, force: true }));

test("two builds are compared only when their benches measure the same", async () => {
  const [first, second] = [commit(), commit()];

  await writeFile(join(root, "lab/bench/measures.json"), '{ "number": 2 }');

  const [changed, after] = [commit(), commit()];

  await requireSameMeasures(root, first, second);
  await requireSameMeasures(root, changed, after);
  await expect(requireSameMeasures(root, second, changed)).rejects.toThrow(CouldNotRun);
  await expect(requireSameMeasures(root, second, after)).rejects.toThrow("(number 1)");
});
