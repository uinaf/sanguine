import { defineConfig } from "vite-plus";

const blood = "node ../tools/pinned.ts blood";
const wasm = "--emit cdylib --target wasm32-unknown-unknown";
const setup = ["sanguine-workspace#setup"];

const input = [
  "**/*.blood",
  "vite.config.ts",
  { pattern: "tools/{pinned,toolchain}.ts", base: "workspace" as const },
];

/** The guard builds only the programs that hold a changed package, by the name of their package. */
export const programs: Record<string, { output: string; command: string }> = Object.fromEntries(
  [
    ["placeholder.add", "dist/placeholder.wasm"],
    ["wasm.open", "dist/core.wasm"],
    ["schemacheck.root", "dist/schemacheck.wasm"],
  ].map(([entry = "", output = ""]) => [
    entry.replace(/\..*/u, ""),
    { output, command: `${blood} build ${entry} ${wasm} -o ${output}` },
  ]),
);

export default defineConfig({
  run: {
    tasks: {
      check: {
        command: [`${blood} check`, `${blood} lint`],
        cache: { input, output: [] },
        dependsOn: setup,
      },
      build: {
        command: Object.values(programs).map(({ command }) => command),
        cache: { input, output: ["dist/**"] },
        dependsOn: ["check"],
      },
      ...Object.fromEntries(
        Object.entries(programs).map(([name, { command }]) => [
          `build-${name}`,
          { command, cache: false as const },
        ]),
      ),
      verify: {
        command: `${blood} test --engine vm`,
        cache: { input, output: [] },
        dependsOn: ["build"],
      },
    },
  },
});
