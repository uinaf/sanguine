import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";

import uinaf, { env, ignorePatterns, options } from "@uinaf/oxlint-config/vite-plus";
import { defineConfig } from "vite-plus";

import { replay } from "./tools/replay.ts";
import { lostEdits, slow } from "./tools/slow.ts";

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

const core = ["setup-runtime", "@sanguine.build/blood#ci-core"];
const quick = ["setup-quick", "@sanguine.build/blood#ci-core"];
const all = ["setup-all", "@sanguine.build/blood#ci-core"];
const codec = ["setup-all", "@sanguine.build/blood#build"];
const builds = [...codec, "@sanguine.build/blood-lint#build", "@sanguine.build/guard#build"];

const disk = "--exclude '**/*.disk.test.ts'";
const recovery = ["commits", "device"];
const crashes = ["holds", "kill"];

const withoutCore = [
  "lab/crowd-proof",
  "model/test",
  "packages/access",
  "packages/artifacts",
  "tools/schema",
  "tools/test",
];

const needCore = ["tools/schema/test/confined", "tools/schema/test/pack"].map(
  (name) => `${name}.test.ts`,
);

const workflows = [
  "node tools/pinned.ts arbitre --profile correctness --shellcheck= --pyflakes=",
  "node tools/pinned.ts zizmor --offline --no-progress .github",
];

const without = (files: Array<string>) => files.map((each) => `--exclude '${each}'`).join(" ");

const ci = (args: string, dependsOn = core) => ({
  command: `vp test run ${args}`,
  cache: false as const,
  dependsOn,
});

const reusable = (args: string, dependsOn = core) => ({ ...ci(args, dependsOn), cache: replay });

export default defineConfig({
  run: {
    tasks: {
      "setup-build": { command: "node tools/setup.ts --build", cache: false },
      "setup-runtime": { command: "node tools/setup.ts --runtime", cache: false },
      "setup-all": {
        command: "node tools/setup.ts",
        cache: false,
        dependsOn: ["setup-build"],
      },
      check: { command: "vp check", cache: false },
      test: { command: "vp test run", cache: false, dependsOn: builds },
      "ci-rest": reusable(
        `--exclude '{lab,model,tools,apps,examples}/**' --exclude 'packages/{server,client,cloudflare,journal,room}/**' ${disk}`,
      ),
      "ci-client": reusable(`--dir packages/client ${disk}`),
      "ci-journal": reusable(`packages/journal/ packages/room/ ${disk}`),
      "ci-cloudflare": reusable(`--dir packages/cloudflare ${disk}`),
      "ci-apps": reusable(`--dir apps ${disk}`),
      "ci-server": reusable(`--dir packages/server ${disk}`),
      "ci-demo": reusable(
        `--maxWorkers=6 --dir examples --exclude 'main-demo/test/{${[...recovery, ...crashes].join(",")}}.test.ts' --exclude 'board/test/journey.test.ts' ${disk}`,
      ),
      "ci-board": reusable("examples/board/test/journey.test.ts"),
      "ci-recovery": reusable(
        [
          "--maxConcurrency=7",
          ...recovery.map((name) => `examples/main-demo/test/${name}.test.ts`),
        ].join(" "),
      ),
      "ci-crashes": reusable(
        crashes.map((name) => `examples/main-demo/test/${name}.test.ts`).join(" "),
      ),
      "ci-journeys": ci("--dir lab/test --exclude '{browser,device,leave}.test.ts'"),
      "ci-browser": ci("lab/test/browser.test.ts lab/test/device.test.ts lab/test/leave.test.ts"),
      "ci-lab": ci("--dir lab --exclude '{test,bench,panel,sim,states}/**'", builds),
      "ci-states": ci("--dir lab/states"),
      "ci-packed": reusable(
        "--dir tools/pack --exclude 'test/starter-{app,festival}.test.ts'",
        all,
      ),
      "ci-starters": reusable(
        "tools/pack/test/starter-app.test.ts tools/pack/test/starter-festival.test.ts",
        all,
      ),
      "ci-schema": reusable("--dir tools --exclude '{pack,blood-lint,test}/**'", codec),
      "ci-tools": {
        command: ["vp test run --dir tools/blood-lint", "vp test run --dir tools/test"],
        cache: false,
        dependsOn: builds,
      },
      "ci-panel": ci("lab/bench/ lab/panel/"),
      "ci-judge": ci("--dir lab/sim --exclude 'test/{exits,exits.guard}.test.ts'"),
      "ci-sim-commands": ci("lab/sim/test/exits.test.ts lab/sim/test/exits.guard.test.ts"),
      "ci-model": {
        command: "vp test run --dir model --exclude 'protocol/**'",
        cache: replay,
        dependsOn: ["@sanguine.build/blood#ci-core"],
      },
      "ci-protocol": {
        command: "vp test run --dir model/protocol",
        cache: replay,
        dependsOn: ["@sanguine.build/blood#ci-core"],
      },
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
      "ci-disk": ci(".disk.test.ts"),
      "test-disk": ci(".disk.test.ts", all),
      "quick-early": ci(
        `--maxWorkers=2 ${withoutCore.map((folder) => `${folder}/`).join(" ")} ${without([...slow, ...needCore])}`,
        [],
      ),
      "quick-core": ci(needCore.join(" "), quick),
      "quick-tests": ci(
        without([...slow, ...needCore, ...withoutCore.map((folder) => `${folder}/**`)]),
        quick,
      ),
      "lost-edits": ci(lostEdits.map((files) => `'${files}'`).join(" "), quick),
      "quick-website": {
        command: ["pnpm --dir apps/www build", "node apps/www/test/static.ts"],
        cache: false,
        dependsOn: quick,
      },
      licenses: { command: "node tools/licenses.ts", cache: false },
      "setup-quick": { command: "node tools/setup.ts --quick", cache: false },
      workflows: { command: workflows, cache: false, dependsOn: ["setup-all"] },
      quick: {
        command: workflows,
        cache: false,
        dependsOn: [
          "check",
          "licenses",
          "setup-quick",
          "quick-early",
          "quick-core",
          "quick-tests",
          "quick-website",
          "@sanguine.build/blood#quick",
          "@sanguine.build/proto-effect#verify",
          "@sanguine.build/schema-tool#verify",
        ],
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
    maxWorkers: Math.min(8, availableParallelism()),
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
