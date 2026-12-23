import { defineConfig } from "vite-plus";

const setup = ["sanguine-workspace#setup"];

export default defineConfig({
  run: {
    tasks: {
      build: {
        command: "node parser/build.ts",
        cache: {
          input: [
            "parser/**",
            "src/{parser,tree}.ts",
            { pattern: "tools/{checkout,exit,pinned,toolchain}.ts", base: "workspace" },
          ],
          output: ["dist/**"],
        },
        dependsOn: setup,
      },
      probe: {
        command: "node probe/main.ts",
        cache: false,
        dependsOn: setup,
      },
      verify: {
        command: "node src/main.ts ../../blood",
        cache: false,
        dependsOn: ["build"],
      },
    },
  },
});
