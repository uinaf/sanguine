import { defineConfig } from "vite-plus";

import { replay } from "../../tools/replay.ts";

const today = Math.floor(Date.now() / 86_400_000);

const parts = 4;
const part = Number(process.env["SIMULATOR_PART"] ?? 0);

function newStories(stories: number, limits: string): string {
  const each = stories / parts;
  const from = today * stories + part * each;

  return `node lab/sim/main.ts --all --from ${from} --stories ${each} ${limits}`;
}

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
          newStories(24_000, "--minutes 14 --least 3000"),
          newStories(12_000, "--minutes 11 --least 1500 --servers 2 --partial"),
        ],
        cwd: "../..",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
    },
  },
});
