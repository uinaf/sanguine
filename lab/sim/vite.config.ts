import { defineConfig } from "vite-plus";

import { replay } from "../../tools/replay.ts";

export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: ["node daily.ts --verify", "node main.ts --known"],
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
