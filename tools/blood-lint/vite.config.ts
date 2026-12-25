import { defineConfig } from "vite-plus";

const setup = ["sanguine-workspace#setup-all"];

export default defineConfig({
  run: {
    tasks: {
      build: {
        command: "node ../build.ts parser",
        cache: {
          input: [
            "parser/**",
            "src/{parser,tree}.ts",
            { pattern: "tools/{blood,build,built,checkout,exit,toolchain}.ts", base: "workspace" },
          ],
          output: ["dist/**"],
        },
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
