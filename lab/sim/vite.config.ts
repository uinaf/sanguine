import { defineConfig } from "vite-plus";

const today = Math.floor(Date.now() / 86_400_000);

const dailyRun = 24_000;

export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: ["node main.ts --stories 1500", "node main.ts --known"],
        cache: { output: [] },
        dependsOn: ["@sanguine.build/blood#build"],
      },
      daily: {
        command: `node lab/sim/main.ts --all --from ${today * dailyRun} --stories ${dailyRun}`,
        cwd: "../..",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
    },
  },
});
