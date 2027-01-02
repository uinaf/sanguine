import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { exit, runMain } from "../../tools/exit.ts";
import { waitAttempt } from "./organize.ts";

function above(name: "MAX_CALLS" | "WAIT_MS"): number | undefined {
  const configured = Number(process.env[`TRIALS_${name}`]);

  return Number.isSafeInteger(configured) && configured > 0
    ? Math.min(configured, 2 ** 31 - 1)
    : undefined;
}

await runMain(async () => {
  const [folder] = process.argv.slice(2);
  const cwd = import.meta.dirname;
  const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
  const target = folder ?? join(cwd, "../../.sanguine/trials");
  const file = await waitAttempt(target, revision, above("MAX_CALLS"), above("WAIT_MS"));
  const last = readFileSync(file, "utf8").trim().split("\n").at(-1) ?? "";
  console.log(file);
  console.log(last);

  if (last.includes('"verdict":"incomplete"')) {
    return exit.couldNotRun;
  }

  return last.includes('"verdict":"passed"') ? exit.ok : exit.failed;
});
