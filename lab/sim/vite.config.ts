import { defineConfig } from "vite-plus";

import { replay } from "../../tools/replay.ts";

export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: ["vp run stories", "vp run known"],
        cache: false,
      },
      stories: {
        command: "node daily.ts --verify",
        cache: replay,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      known: {
        command: "node main.ts --known",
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
