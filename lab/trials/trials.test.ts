import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished, test } from "vite-plus/test";

import { startApp } from "../../packages/testing/src/testing.ts";
import { caller, conflictRows, rows, runName } from "./http.ts";
import { judge, picture } from "./judge.ts";
import { attempt } from "./play.ts";
import { summarize } from "./record.ts";
import { agent, lamp, Plan, scenarios, tasks } from "./tasks.ts";

function scratch() {
  const folder = mkdtempSync(join(tmpdir(), "trials-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));

  return folder;
}

test("read and changed keep lookup IDs separate from opaque edit references", () => {
  const fields = { title: "Task 1", week: 20, owner: "Ada", note: "Bring checklist 1" };

  const answer = (ref: string) =>
    `<canvas-data tag>\n${JSON.stringify(["n1", "task", fields, ref])}\n</canvas-data tag>`;

  const expected = [{ id: "n1", ...fields, ref: "n1.opaque-1" }];
  expect(rows(answer("n1.opaque-1"))).toEqual(expected);
  expect(conflictRows(answer("n1.opaque-1"), () => expect.fail("skipped a complete row"))).toEqual(
    expected,
  );
  expect(() => rows(answer("n1"))).toThrow("missing observation reference");
});

test.each(scenarios)("scripted HTTP: %s", async (scenario) => {
  const file = await attempt(scratch(), "test", scenario);
  const trace = readFileSync(file, "utf8");
  expect(summarize(file), trace.trim().split("\n").at(-1)).toMatchObject({
    scenario,
    description: tasks[scenario].description,
    verdict: "passed",
  });
  expect(trace).toContain('"stage":"after restart"');

  if (scenario === "lostRead" || scenario === "lostChanged") {
    const tools = [...trace.matchAll(/^\{"tool":"(\w+)"/gmu)].map((match) => match[1]);
    expect(tools).toEqual([
      "start",
      "read",
      scenario === "lostRead" ? "read" : "edit",
      "edit",
      "read",
      "edit",
      "finish",
    ]);
    expect(trace).toContain('"outcome":"withheld by script"');

    const refusal = ": stale_observation.";

    expect(trace).toContain(refusal);
    expect(trace.indexOf('"stage":"after old update"')).toBeGreaterThan(trace.indexOf(refusal));
  }

  if (scenario === "demo" || scenario === "lostRead" || scenario === "lostChanged") {
    expect(trace.indexOf('"stage":"after undo"')).toBeGreaterThan(
      trace.indexOf('"stage":"after restart"'),
    );
  }
});

test.each(["wrong field", "unclosed run"])("reject a saved %s after restart", async (fault) => {
  await using app = await startApp(new URL("server.ts", import.meta.url));
  const call = caller(app.url, () => {}, AbortSignal.timeout(15_000));
  const run = runName(await call("start", { agent, task: tasks.recovery.prompt }));
  const set = fault === "wrong field" ? { ...lamp, owner: "Ben" } : lamp;
  await call("edit", { run, changes: [{ create: "task", as: "lamps", set }] });

  if (fault === "wrong field") {
    await call("finish", { run });
  }

  await app.kill();
  await app.start();
  const saved = picture(await app.openTab(Plan));
  expect(saved.cards).toHaveLength(1);
  expect(() => judge("recovery", [], saved)).toThrow(
    fault === "wrong field" ? "expected one new lamp task" : "expected finished, saw open",
  );
});

test("a killed recorder keeps its calls and a torn verdict cannot pass", () => {
  const folder = scratch();

  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { begin } from "./record.ts";
    const { record } = begin(process.argv[1], "test", "people");
    record({ tool: "start" });
    process.kill(process.pid, "SIGKILL");
  `,
      folder,
    ],
    { cwd: import.meta.dirname, timeout: 15_000 },
  );

  expect(child.signal).toBe("SIGKILL");
  const [name = expect.fail("missing attempt")] = readdirSync(folder);
  const file = join(folder, name);
  const partial = { calls: 1, verdict: "incomplete" };
  expect(summarize(file)).toMatchObject(partial);
  appendFileSync(file, '{"verdict":"passed","elapsedMs":');
  expect(summarize(file)).toMatchObject(partial);
  appendFileSync(file, "9}");
  expect(summarize(file)).toMatchObject(partial);
});
