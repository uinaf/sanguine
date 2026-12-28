import { readFileSync } from "node:fs";
import { join } from "node:path";

import uinaf, { env, ignorePatterns, options } from "@uinaf/oxlint-config/vite-plus";
import { defineConfig } from "vite-plus";

import { replay } from "./tools/replay.ts";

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

const still = ["check", "licenses", "workflows"];

const builds = [
  "setup-all",
  "@sanguine.build/blood#build",
  "@sanguine.build/blood-lint#build",
  "@sanguine.build/guard#build",
];

export default defineConfig({
  run: {
    tasks: {
      "setup-build": { command: "node tools/setup.ts --build", cache: false },
      "setup-all": {
        command: "node tools/setup.ts",
        cache: false,
        dependsOn: ["setup-build"],
      },
      check: { command: "vp check", cache: false },
      test: { command: "vp test run", cache: false, dependsOn: builds },
      "test-model": {
        command: "vp test run --dir model",
        cache: replay,
        dependsOn: ["@sanguine.build/blood#build"],
      },
      "test-browser": {
        command:
          "vp test run --dir lab --exclude 'bench/**' --exclude 'panel/**' --exclude 'sim/**'",
        cache: false,
        dependsOn: builds,
      },
      "test-packed": {
        command: "vp test run --dir tools --exclude 'blood-lint/**' --exclude 'test/**'",
        cache: replay,
        dependsOn: builds,
      },
      "test-tools": {
        command: [
          "vp test run --dir tools/blood-lint",
          "vp test run --dir tools/test",
          "vp test run --dir lab/bench",
          "vp test run --dir lab/panel",
          "vp test run --dir lab/sim",
        ],
        cache: false,
        dependsOn: builds,
      },
      "test-rest": {
        command:
          "vp test run --exclude 'lab/**' --exclude 'model/**' --exclude 'tools/**' --exclude '**/*.disk.test.ts'",
        cache: replay,
        dependsOn: builds,
      },
      "test-disk": { command: "vp test run .disk.test.ts", cache: false, dependsOn: builds },
      licenses: { command: "node tools/licenses.ts", cache: false },
      workflows: {
        command: [
          "node tools/pinned.ts arbitre --profile correctness --shellcheck= --pyflakes=",
          "node tools/pinned.ts zizmor --offline --no-progress .github",
        ],
        cache: false,
        dependsOn: ["setup-all"],
      },
      "ready-without-tests": {
        command: "node tools/doctor.ts",
        cache: false,
        dependsOn: [...still, "@sanguine.build/blood#build"],
      },
      ready: { command: "node tools/doctor.ts", cache: false, dependsOn: [...still, "test"] },
    },
  },
  test: {
    include: ["**/*.test.ts"],
    globalSetup: "./tools/run-folder.ts",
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
  fmt: {
    ignorePatterns: [...ignoredByGit, "docs/{promises,rules}.md", "pnpm-lock.yaml", ...generated],
  },
  lint: {
    extends: [uinaf],
    env,
    ignorePatterns: [...ignorePatterns, ...ignoredByGit, ...generated],
    options: { ...options, typeCheck: true },
    overrides: [{ files: ["examples/**", "lab/**", "tools/**"], rules: { "no-console": "off" } }],
  },
});
