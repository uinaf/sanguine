import { defineConfig } from "vite-plus";

const blood = "node ../tools/pinned.ts blood";
const setup = ["sanguine-workspace#setup"];

const input = [
  "**/*.blood",
  "vite.config.ts",
  { pattern: "tools/{pinned,toolchain}.ts", base: "workspace" as const },
];

export default defineConfig({
  run: {
    tasks: {
      check: {
        command: [`${blood} check`, `${blood} lint`],
        cache: { input, output: [] },
        dependsOn: setup,
      },
      build: {
        command: [
          `${blood} build placeholder.add --emit cdylib --target wasm32-unknown-unknown -o dist/placeholder.wasm`,
          `${blood} build schemacheck.root --emit cdylib --target wasm32-unknown-unknown -o dist/schemacheck.wasm`,
        ],
        cache: { input, output: ["dist/**"] },
        dependsOn: ["check"],
      },
      verify: {
        command: `${blood} test --engine vm`,
        cache: { input, output: [] },
        dependsOn: ["build"],
      },
    },
  },
});
