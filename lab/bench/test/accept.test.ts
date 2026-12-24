import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { parse } from "valibot";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";

import { Budget } from "../budget.ts";

const source = join(import.meta.dirname, "../../..");
const file = "lab/bench/budget.json";
const leftOut = new Set([".blood", ".cache"]);
const [workload, step, count] = ["edit", "move 100 objects, one by one", "disk syncs"];
let root = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-accept-"));
  await Promise.all(
    ["blood", "lab", "packages", "proto", "tools", "package.json", "tsconfig.json"].map((path) =>
      cp(join(source, path), join(root, path), {
        recursive: true,
        verbatimSymlinks: true,
        filter: (from) => !leftOut.has(basename(from)),
      }),
    ),
  );
  await symlink(join(source, "node_modules"), join(root, "node_modules"));
});

afterAll(() => rm(root, { recursive: true, force: true }));

const read = async (folder: string): Promise<Budget> =>
  parse(Budget, JSON.parse(await readFile(join(folder, file), "utf8")));

type Result = { code: number | null; output: string };

function runIn(folder: string, script: string, ...args: Array<string>): Result {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [join(folder, "lab/bench", script), ...args],
    { encoding: "utf8" },
  );

  return { code: status, output: stdout + stderr };
}

const acceptIn = (folder: string, why: string): Result => runIn(folder, "main.ts", "accept", why);

test("without the built core or the pinned tools it could not run, and names the command", async () => {
  const [core, away] = [join(root, "blood/dist/core.wasm"), join(root, "core.wasm")];

  await rename(core, away);

  const counted = runIn(root, "main.ts", "check", "edit");

  await rename(away, core);
  expect(counted).toEqual({
    code: 2,
    output:
      "could not run: blood/dist/core.wasm or its stamp is missing. Run: node tools/build.ts core\n",
  });

  for (const script of ["time/main.ts", "time/codec.ts"]) {
    expect(runIn(root, script, "HEAD")).toEqual({
      code: 2,
      output: "could not run: the pinned tools are missing. Run: pnpm run setup\n",
    });
  }
});

test("accept refuses a short reason and leaves the budget as it was", async () => {
  const before = await readFile(join(root, file), "utf8");

  for (const why of ["", "it is right"]) {
    const { code, output } = acceptIn(root, why);

    expect(output).toContain("could not run: the reason must have 15 letters or more");
    expect(code).toBe(2);
  }

  expect(await readFile(join(root, file), "utf8")).toBe(before);
});

test("accept writes the new number and its reason, and changes no other step", async () => {
  const right = await read(source);
  const old = await read(root);
  const [now, wrong] = [right, old].map((budget) => budget.workloads[workload]?.[step]);
  const why = "the test had put a wrong number here";

  if (now === undefined || wrong === undefined) {
    throw new Error(`the budget has no step "${step}"`);
  }

  wrong.counts[count] = 99;
  await writeFile(join(root, file), JSON.stringify(old));

  const { code, output } = acceptIn(root, why);

  expect(output).toContain(`${workload}, ${step}: ${count}: old 99, new ${now.counts[count]}\n`);
  expect(code).toBe(0);
  now.why = why;
  expect(await read(root)).toEqual(right);
}, 300_000);
