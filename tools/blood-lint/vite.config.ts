import { defineConfig } from "vite-plus";

const setup = ["sanguine-workspace#setup"];

export default defineConfig({
  run: {
    tasks: {
      build: {
        command: "node ../build.ts parser",
        cache: {
          input: [
            "parser/**",
            "src/{parser,tree}.ts",
            {
              pattern: "tools/{blood,build,built,checkout,exit,run,toolchain}.ts",
              base: "workspace",
            },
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
      search: {
        command: "node search/main.ts",
        cache: false,
        dependsOn: ["build"],
      },
      verify: {
        command: ["node src/main.ts ../../blood", "node search/main.ts --seed 401900 --count 160"],
        cache: false,
        dependsOn: ["build"],
      },
    },
  },
});
