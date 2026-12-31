import { execFileSync } from "node:child_process";
import { join } from "node:path";

import { exit, runMain } from "../../tools/exit.ts";
import { attempt } from "./play.ts";
import { skipped, summarize } from "./record.ts";
import { scenarios } from "./tasks.ts";

await runMain(async () => {
  const files = process.argv.slice(2);

  if (!files.length) {
    const cwd = import.meta.dirname;
    const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
    const folder = join(cwd, "../../.sanguine/trials");
    console.log("Scripted HTTP. Skipped:", skipped.join(", "));

    for (const scenario of scenarios) {
      const file = await attempt(folder, revision, scenario);
      files.push(file);
      console.log(file);
    }
  }

  const results = files.map(summarize);
  console.table(
    results.map(({ scenario, fixture, driver, revision, verdict, calls, elapsedMs, missing }) => ({
      scenario,
      fixture,
      driver,
      revision: revision?.slice(0, 9),
      verdict,
      calls,
      elapsedMs,
      missing,
    })),
  );

  if (results.some((result) => result.verdict === "incomplete")) {
    return exit.couldNotRun;
  }

  return results.some((result) => result.verdict === "failed") ? exit.failed : exit.ok;
});
