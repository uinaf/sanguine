import { parseArgs } from "node:util";

import { runMain } from "../../tools/exit.ts";
import { plant } from "./src/plant.ts";

const usage = `node lab/sim/main.ts [options]

  --stories <n>     stories to play, one seed each. 1000 when not given
  --from <n>        first seed. 1 when not given
  --servers <n>     servers in each story, 1 or 2. 1 when not given
  --real            real SQLite and a real socket in place of the fakes
  --all             go on after a broken promise, and shrink one story of each kind
  --quick           do not shrink
  --partial         do not fail when a case never occurred

  --replay <token>  play one story again. --trace prints every event
  --known           play the stories that fail until their issue is built
  --breaks          plant every deliberate break and say what the simulator catches

  --break <patch>   plant this patch first. Works with everything above
  --core <file>     another build of the core

It exits with 0 for good, 1 for a broken promise or a case that never occurred,
and 2 when it could not run.`;

await runMain(async () => {
  const { values } = parseArgs({
    options: {
      stories: { type: "string", default: "1000" },
      from: { type: "string", default: "1" },
      servers: { type: "string", default: "1" },
      real: { type: "boolean", default: false },
      all: { type: "boolean", default: false },
      quick: { type: "boolean", default: false },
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

    return await runCommand({ ...values, core: values.core ?? planted.core });
  } finally {
    await planted.remove();
  }
});
