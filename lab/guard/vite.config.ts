import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      build: {
        command:
          "node ../../../tools/pinned.ts blood build sample.add --emit cdylib --target wasm32-unknown-unknown -o dist/sample.wasm",
        cwd: "sample",
        cache: {
          input: [
            "sample/**/*.blood",
            "vite.config.ts",
            { pattern: "tools/{pinned,toolchain}.ts", base: "workspace" as const },
          ],
          output: ["sample/dist/**"],
        },
        dependsOn: ["sanguine-workspace#setup", "@sanguine.build/blood#build"],
      },
    },
  },
});
