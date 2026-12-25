import { defineConfig } from "vite-plus";

import { replay } from "../../tools/replay.ts";

export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: "node main.ts",
        cache: replay,
        dependsOn: ["@sanguine.build/blood#build"],
      },
    },
  },
});
