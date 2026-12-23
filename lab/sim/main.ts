import { parseArgs } from "node:util";

import { CouldNotRun, runMain } from "../../tools/exit.ts";
import { plant } from "./src/plant.ts";
import { exitCodes } from "./src/verdict.ts";

const usage = `node lab/sim/main.ts [options]

  --stories <n>     stories to play, one seed each. 1000 when not given
  --from <n>        first seed. 1 when not given
  --servers <n>     servers in each story, 1 or 2. 1 when not given
  --real            real SQLite and a real socket in place of the fakes
  --all             go on after a broken promise, and shrink one story of each kind
  --quick           do not shrink
  --json            one line of JSON for each trouble, and one for the run
  --partial         do not fail when a case never occurred

  --replay <token>  play one story again. --trace prints every event
  --known           play the stories that fail until their issue is built
  --breaks          plant every deliberate break and say what the simulator catches

  --break <patch>   plant this patch first. Works with everything above
  --core <file>     another build of the core

Exit codes:
  0  every promise was kept
  1  the judge says that a promise is broken
  2  it could not run
  3  the product or the simulator crashed
  4  a story timed out
  5  a loop called the journal or a socket in a way that the rules do not allow
  6  the stories are good, but a case never occurred or the known failures changed`;

function crash(error: unknown): number {
  console.error("crashed:", error);

  return exitCodes.crashed;
}

process.on("uncaughtException", (error) => {
  process.exit(crash(error));
});

await runMain(async () => {
  const { values } = parseArgs({
    options: {
      stories: { type: "string", default: "1000" },
      from: { type: "string", default: "1" },
      servers: { type: "string", default: "1" },
      real: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      quick: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      partial: { type: "boolean", default: false },
      replay: { type: "string" },
      trace: { type: "boolean", default: false },
      known: { type: "boolean", default: false },
      breaks: { type: "boolean", default: false },
      break: { type: "string", multiple: true, default: [] },
      core: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });

  if (values.help) {
    console.log(usage);

    return 0;
  }

  const planted = await plant(values.break);

  try {
    const { runCommand } = await import("./src/command.ts");

    return await runCommand({ ...values, core: values.core ?? planted.core }).catch(
      (error: unknown) => {
        if (error instanceof CouldNotRun) {
          throw error;
        }

        return crash(error);
      },
    );
  } finally {
    await planted.remove();
  }
});
