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
            "src/{load,parser,tree}.ts",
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
      search: {
        command: "node search/main.ts",
        cache: false,
        dependsOn: ["build"],
      },
      verify: {
        command: [
          "node src/main.ts --host ../../blood/wasm --host ../../blood/schema-check ../../blood",
          "node search/main.ts --seed 301710 --count 160",
        ],
        cache: false,
        dependsOn: ["build"],
      },
    },
  },
});
