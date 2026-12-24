import { readFileSync } from "node:fs";
import { join } from "node:path";

import uinaf, { env, ignorePatterns, options } from "@uinaf/oxlint-config/vite-plus";
import { defineConfig } from "vite-plus";

const ignoredByGit = readFileSync(join(import.meta.dirname, ".gitignore"), "utf8")
  .split("\n")
  .filter((line) => line !== "")
  .map((line) => (line.endsWith("/") ? `**/${line}**` : `**/${line}`));

const generated = [
  "packages/core/gen/**",
  "proto/gen/**",
  "proto/effect/gen/**",
  "tools/schema/strict/{v*,core}.ts",
];

export default defineConfig({
  run: {
    tasks: {
      check: { command: "vp check", cache: false },
      test: {
        command: "vp test run",
        cache: false,
        dependsOn: [
          "@sanguine.build/blood#build",
          "@sanguine.build/blood-lint#build",
          "@sanguine.build/guard#build",
        ],
      },
      licenses: { command: "node tools/licenses.ts", cache: false },
      workflows: {
        command: [
          "node tools/pinned.ts actionlint -shellcheck= -pyflakes=",
          "node tools/pinned.ts zizmor --offline --no-progress .github",
        ],
        cache: false,
        dependsOn: ["setup"],
      },
      ready: {
        command: "node tools/doctor.ts",
        cache: false,
        dependsOn: ["check", "test", "licenses", "workflows"],
      },
    },
  },
  test: {
    ...(process.env["GUARD_REPORT"] === undefined ? null : { runner: "./lab/guard/runner.ts" }),
    include: ["**/*.test.ts"],
    exclude: ignoredByGit,
    passWithNoTests: false,
    maxWorkers: "100%",
    reporters: [
      "default",
      ...(process.env["GITHUB_ACTIONS"] === undefined ? [] : ["github-actions"]),
      "./tools/slowest.ts",
    ],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    expect: { poll: { timeout: 30_000 } },
  },
  fmt: { ignorePatterns: [...ignoredByGit, "docs/rules.md", "pnpm-lock.yaml", ...generated] },
  lint: {
    extends: [uinaf],
    env,
    ignorePatterns: [...ignorePatterns, ...ignoredByGit, ...generated],
    options: { ...options, typeCheck: true },
    overrides: [{ files: ["lab/**", "tools/**"], rules: { "no-console": "off" } }],
  },
});
