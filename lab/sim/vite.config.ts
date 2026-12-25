import { defineConfig } from "vite-plus";

const today = Math.floor(Date.now() / 86_400_000);

const dailyRun = 24_000;

export default defineConfig({
  run: {
    tasks: {
      stories: {
        command: "node main.ts --stories 1500",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      known: {
        command: "node main.ts --known",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      verify: { command: ["vp run stories", "vp run known"], cache: false },
      daily: {
        command: `node lab/sim/main.ts --all --from ${today * dailyRun} --stories ${dailyRun}`,
        cwd: "../..",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
    },
  },
});
