import { defineConfig } from "vite-plus";

const blood = "node ../tools/pinned.ts blood";
const setup = ["sanguine-workspace#setup-build"];

const input = [
  "**/*.blood",
  "vite.config.ts",
  { pattern: "tools/{blood,build,built,pinned,toolchain}.ts", base: "workspace" as const },
];

const wasm = { output: "dist/core.wasm", command: "node ../tools/build.ts core" };

/** The guard builds only the programs that hold a changed package, by the name of their package. */
export const programs: Record<string, { output: string; command: string }> = {
  wasm,
  schemacheck: { output: "dist/schemacheck.wasm", command: "node ../tools/build.ts codec" },
};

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
      "ci-core": {
        command: wasm.command,
        cache: { input, output: [wasm.output, "dist/core.stamp"] },
        dependsOn: setup,
      },
      quick: {
        command: [`${blood} check`, `${blood} lint`, `${blood} test --engine vm`],
        cache: { input, output: [] },
        dependsOn: ["ci-core"],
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
