import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      build: {
        command: "node ../../tools/build.ts sample",
        cache: {
          input: [
            "sample/**/*.blood",
            "vite.config.ts",
            { pattern: "tools/{blood,build,built,toolchain}.ts", base: "workspace" as const },
          ],
          output: ["sample/dist/**"],
        },
        dependsOn: ["sanguine-workspace#setup-all", "@sanguine.build/blood#build"],
      },
    },
  },
});
