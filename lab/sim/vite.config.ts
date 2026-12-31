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
      stories: {
        command: "node daily.ts --verify",
        cache: replay,
        dependsOn: ["@sanguine.build/blood#ci-core"],
      },
      ...Object.fromEntries(
        [1, 2, 3].map((job) => [
          `stories-${job}`,
          {
            command: `node daily.ts --verify --part ${job}/3`,
            cache: { ...replay, output: [`dist/${job}.json`] },
            dependsOn: ["@sanguine.build/blood#ci-core"],
          },
        ]),
      ),
      known: {
        command: "node main.ts --known",
        cache: replay,
        dependsOn: ["@sanguine.build/blood#ci-core"],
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
