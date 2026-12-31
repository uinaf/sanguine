import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, test } from "vite-plus/test";

import { root } from "../built.ts";

const run = promisify(execFile);

async function setupsOf(...tasks: ReadonlyArray<string>): Promise<Array<string>> {
  const { stdout } = await run(
    join(root, "node_modules/.bin/vp"),
    ["run", "--dry-run", "--json", ...tasks],
    { cwd: root },
  );

  return (
    stdout
      .match(/setup\.ts"(?:,\s*"--build")?/gu)
      ?.map((found) => found.replaceAll(/[\s",]+/gu, " ").trim()) ?? []
  );
}

test("the demo, the starter and the lab install only what builds the core", async () => {
  expect(await setupsOf("@sanguine.build/blood#build")).toEqual(["setup.ts --build"]);
});

test("whatever starts tests installs everything first", async () => {
  for (const task of ["test-rest", "test-disk", "test-tools"]) {
    expect((await setupsOf(task)).toSorted(), task).toEqual(["setup.ts", "setup.ts --build"]);
  }

  expect(await setupsOf("verify")).toContain("setup.ts");
});
