import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { exit } from "../../../tools/exit.ts";

const run = (host: string, env: Readonly<Record<string, string>> = {}) => {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["--no-warnings", join(import.meta.dirname, "../main.ts"), host, "--tiny"],
    { encoding: "utf8", env: { ...process.env, ...env } },
  );

  return { status, said: `${stdout}${stderr}` };
};

test.for(["node", "workerd"])("a tiny crowd on %s loses nothing", (host) => {
  expect(run(host)).toEqual({ status: exit.ok, said: expect.stringContaining("GOOD: ") });
});

test("a server that says `saved` for an edit that it dropped is found", () => {
  expect(run("node", { SANGUINE_CROWD_FAULT: "drop" })).toEqual({
    status: exit.promiseBroken,
    said: expect.stringContaining("BROKEN: 1 edits are lost"),
  });
});
