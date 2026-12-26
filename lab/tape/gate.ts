import { CouldNotRun, runMain } from "../../tools/exit.ts";
import { gate, readPlan } from "./shards.ts";

const usage = "use: node lab/tape/gate.ts --plan <file> --data <dir> --results <dir> --build <dir>";

await runMain(async () => {
  const args = process.argv.slice(2);

  const value = (name: string): string | undefined => {
    const at = args.indexOf(name);

    return at < 0 ? undefined : args[at + 1];
  };

  const planFile = value("--plan");
  const dataDir = value("--data");
  const resultsDir = value("--results");
  const buildDir = value("--build");

  if (
    planFile === undefined ||
    dataDir === undefined ||
    resultsDir === undefined ||
    buildDir === undefined
  ) {
    throw new CouldNotRun(usage);
  }

  const plan = await readPlan(planFile);
  const report = await gate({ plan, dataDir, resultsDir, buildDir });

  for (const error of report.errors) {
    console.error(error);
  }

  console.log(JSON.stringify(report));

  return report.ok ? 0 : 1;
});
