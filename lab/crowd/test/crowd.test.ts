import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { exit } from "../../../tools/exit.ts";

const run = (host: string, ...more: ReadonlyArray<string>) => {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ["--no-warnings", join(import.meta.dirname, "../main.ts"), host, "--tiny", ...more],
    { encoding: "utf8" },
  );

  return { status, said: `${stdout}${stderr}` };
};

test.for(["node", "workerd"])("a tiny crowd on %s loses nothing", (host) => {
  expect(run(host)).toEqual({ status: exit.ok, said: expect.stringContaining("GOOD: ") });
});

test.for<[string, ReadonlyArray<string>, string]>([
  ["an idle agent outside the server", ["--agents", "outside", "--fault", "idle"], "outside"],
  ["cards fewer than an agent edit", ["--cards", "5"], "at least 6"],
])("a plan that cannot do what it says is refused: %s", ([, more, said]) => {
  const { status, said: told } = run("node", ...more);

  expect(status).toBe(exit.couldNotRun);
  expect(told).toContain(said);
});

test.for<[string, number, string]>([
  ["drop", exit.promiseBroken, "BROKEN: 1 edits are lost"],
  ["refuse", exit.couldNotRun, "COULD NOT MEASURE: 1 edits of people were refused"],
  ["silent", exit.couldNotRun, "COULD NOT MEASURE: 1 edits have no answer"],
  ["idle", exit.couldNotRun, "of them saved nothing in the last part of the work: agent 0"],
  [
    "away",
    exit.couldNotRun,
    "of them were not there all the time, so the server had less to do: viewer",
  ],
  ["late", exit.couldNotRun, "COULD NOT MEASURE: 4 of them did not have entry"],
  ["small", exit.couldNotRun, "COULD NOT MEASURE: 1 edits had another number of cards"],
])("the planted mistake `%s` is found", ([fault, status, said]) => {
  expect(run("node", "--fault", fault)).toEqual({ status, said: expect.stringContaining(said) });
});
