import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, expect, onTestFinished, test } from "vite-plus/test";

import { root } from "../../built.ts";
import { installedTool, tools } from "../../toolchain.ts";
import { packAll } from "../src/pack.ts";
import { openRegistry, type Registry } from "../src/registry.ts";
import { cleanEnvironment, type Ended, run } from "../src/run.ts";

const node = join(installedTool(root, tools.oldNode), "bin/node");
const npm = join(installedTool(root, tools.oldNode), "lib/node_modules/npm/bin/npm-cli.js");
const vitest = "node_modules/vitest/vitest.mjs";
const outside = join(import.meta.dirname, "outside");

let folder = "";
let registry: Registry = { url: "", close: () => {} };

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "sanguine-outside-"));
  registry = await openRegistry(await packAll(join(folder, "tarballs")), [
    { folder: "packages/testing", name: "vite", servedAs: "vite" },
  ]);
  await cp(outside, join(folder, "app"), { recursive: true });
  await writeFile(join(folder, "empty.npmrc"), "");

  const installed = await run(
    node,
    [npm, "install", "--no-audit", "--no-fund"],
    join(folder, "app"),
    {
      HOME: folder,
      npm_config_registry: registry.url,
      npm_config_userconfig: join(folder, "empty.npmrc"),
      npm_config_cache: join(folder, ".npm"),
      npm_config_update_notifier: "false",
    },
  );

  expect(installed, installed.problems).toMatchObject({ code: 0 });
});

afterAll(async () => {
  registry.close();
  await rm(folder, { recursive: true, force: true });
});

const argsFor = (check: string) => [
  ...[vitest, "run", "--reporter=verbose", "--no-color", `${check}.check.ts`],
];

async function play(check: string, change?: { file: string; from: string; to: string }) {
  const app = join(folder, "app");

  if (change === undefined) {
    return run(node, argsFor(check), app);
  }

  const path = join(app, change.file);
  const good = await readFile(path, "utf8");

  expect(good.split(change.from), "the place of the mistake").toHaveLength(2);
  await writeFile(path, good.replace(change.from, change.to));

  try {
    return await run(node, argsFor(check), app);
  } finally {
    await writeFile(path, good);
  }
}

const isUp = (url: string): Promise<boolean> =>
  fetch(url).then(
    () => true,
    () => false,
  );

const failedIn = ({ output, problems }: Ended): Array<string> =>
  [
    ...new Set(
      [...`${output}${problems}`.matchAll(/FAIL .*? > (?<name>.*)/gu)].map(
        ({ groups }) => groups?.["name"] ?? "",
      ),
    ),
  ].toSorted();

test("a project outside tests its action, its agent and a crash", async () => {
  const good = await play("app");

  expect(good.output, good.problems).toMatch(/Tests +3 passed \(3\)/u);

  const bad = await play("app", { file: "plan.ts", from: "task.week + 1", to: "task.week + 2" });

  expect(bad.code).toBe(1);
  expect(failedIn(bad)).toContain("the action moves each task by one week");
  expect(failedIn(bad)).toContain("the agent moves each task by one week");
});

test("a project outside tests its own journal, and hears what that does not show", async () => {
  const good = await play("journal");

  expect(good.output, good.problems).toMatch(/Tests +42 passed \| 23 skipped \(65\)/u);
  expect(good.problems).toContain(
    "testJournal skips what needs secondProcess, damage, time, restore. So nothing here shows that a save survives a crash.",
  );

  const bad = await play("journal", {
    ...{ file: "journal.ts", from: "canvas?.history === history && canvas.fence === fence" },
    to: "canvas?.history === history",
  });

  expect(bad.code).toBe(1);
  expect(failedIn(bad)).toContain("an old owner, another history and another head store nothing");
});

test.each(["SIGINT", "SIGKILL"] as const)(
  "an app that no test closes ends when %s ends the runner",
  async (signal) => {
    const app = join(folder, "app");
    const file = join(app, "url.txt");

    await rm(file, { force: true });

    const runner = spawn(node, argsFor("hanging"), {
      ...{ cwd: app, env: cleanEnvironment(), stdio: "ignore" },
    });

    onTestFinished(() => {
      runner.kill("SIGKILL");
    });

    const readUrl = () => readFile(file, "utf8").catch(() => "");

    await expect.poll(readUrl).toContain("http://localhost:");

    const url = await readUrl();
    const isOver = once(runner, "exit");

    expect(await isUp(url)).toBe(true);
    runner.kill(signal);
    await isOver;
    await expect.poll(() => isUp(url)).toBe(false);
  },
);

test("the types of the project fit", async () => {
  await writeFile(
    join(folder, "app/tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        ...{ module: "nodenext", target: "es2025", lib: ["esnext", "dom"], strict: true },
        ...{ noEmit: true, allowImportingTsExtensions: true, skipLibCheck: true, types: ["node"] },
        typeRoots: [join(root, "node_modules/@types")],
      },
      include: ["*.ts"],
    }),
  );
  expect(await run(join(root, "node_modules/.bin/tsc"), ["-p", "."], join(folder, "app"))).toEqual({
    ...{ code: 0, output: "", problems: "" },
  });
});
