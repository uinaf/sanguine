import { defineConfig } from "vite-plus";

import { replay } from "../../tools/replay.ts";

const today = Math.floor(Date.now() / 86_400_000);

const dailyRun = 24_000;
const withTwoServers = 12_000;

export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: ["node main.ts --stories 1500", "node main.ts --known"],
        cache: replay,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      daily: {
        command: [
          `node lab/sim/main.ts --all --from ${today * dailyRun} --stories ${dailyRun}`,
          `node lab/sim/main.ts --all --from ${today * withTwoServers} --stories ${withTwoServers} --servers 2 --partial`,
        ],
        cwd: "../..",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
    },
  },
});
