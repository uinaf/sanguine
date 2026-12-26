import { defineConfig } from "vite-plus";

import { replay } from "../../tools/replay.ts";

export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: ["node main.ts --stories 1500", "node main.ts --known"],
        cache: replay,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      daily: {
        command: "node lab/sim/daily.ts",
        cwd: "../..",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
    },
  },
});
