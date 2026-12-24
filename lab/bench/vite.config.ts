import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      verify: {
        command: "node main.ts",
        cache: false,
        dependsOn: ["@sanguine.build/blood#build"],
      },
    },
  },
});
