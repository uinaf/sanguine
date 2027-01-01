import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { exit, runMain } from "../../tools/exit.ts";
import { waitAttempt } from "./organize.ts";

await runMain(async () => {
  const [folder] = process.argv.slice(2);
  const cwd = import.meta.dirname;
  const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
  const configured = Number(process.env["TRIALS_MAX_CALLS"]);
  const maxCalls = Number.isSafeInteger(configured) && configured > 0 ? configured : 500;
  const file = await waitAttempt(folder ?? join(cwd, "../../.sanguine/trials"), revision, maxCalls);
  const last = readFileSync(file, "utf8").trim().split("\n").at(-1) ?? "";
  console.log(file);
  console.log(last);

  return last.includes('"verdict":"passed"') ? exit.ok : exit.failed;
});
