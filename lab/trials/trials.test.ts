import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { literal, object, safeParse, string } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { startApp } from "../../packages/testing/src/testing.ts";
import { caller, conflictRows, placedRows, rows, runName } from "./http.ts";
import { judge, picture } from "./judge.ts";
import { layout, OrganizeReportSchema, organizeAttempt } from "./organize.ts";
import { attempt } from "./play.ts";
import { summarize } from "./record.ts";
import { agent, Board, heldCard, lamp, organizePrompt, Plan, scenarios, tasks } from "./tasks.ts";

function scratch() {
  const folder = mkdtempSync(join(tmpdir(), "trials-"));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));

  return folder;
}

function records(file: string): Array<unknown> {
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => {
      const value: unknown = JSON.parse(line);

      return value;
    });
}

const ReportEvent = object({ stage: literal("report"), report: OrganizeReportSchema });

function reportOf(file: string) {
  for (const event of records(file)) {
    const parsed = safeParse(ReportEvent, event);

    if (parsed.success) {
      return parsed.output.report;
    }
  }

  throw new Error("missing organize report");
}

const UndoEvent = object({
  stage: literal("undo"),
  result: object({ status: string(), code: string(), message: string(), next: string() }),
});

function undoOf(file: string) {
  for (const event of records(file)) {
    const parsed = safeParse(UndoEvent, event);

    if (parsed.success) {
      return parsed.output.result;
    }
  }

  return undefined;
}

function waitFor(child: ReturnType<typeof spawn>, text: string) {
  return new Promise<string>((resolve, reject) => {
    let output = "";

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`missing "${text}" in: ${output}`));
    }, 30_000);

    const cleanup = () => {
      clearTimeout(timer);
      child.stdout?.off("data", onData);
      child.stderr?.off("data", onData);
      child.off("exit", onExit);
    };

    const onData = (chunk: Buffer) => {
      output += chunk.toString();

      if (output.includes(text)) {
        cleanup();
        resolve(output);
      }
    };

    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      cleanup();
      reject(new Error(`exited with ${code ?? signal}: ${output}`));
    };

    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("exit", onExit);
  });
}

function outsideTrial(folder: string, env: Readonly<Record<string, string>> = {}) {
  const child = spawn(process.execPath, ["wait.ts", folder], {
    cwd: import.meta.dirname,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...env },
  });

  onTestFinished(() => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
  });

  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });

  return { child, exited };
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

  if (scenario === "organize") {
    const report = reportOf(file);
    expect(report.hard).toEqual([]);
    expect(report.missing).toEqual([]);
    expect(report.added).toEqual([]);
    expect(report.changedTitles).toEqual([]);
    expect(report.held.stayed).toBe(true);
    expect(report.overlaps.before).toHaveLength(6);
    expect(report.overlaps.after).toEqual([]);
    expect(report.bounds.after).toEqual({ x: 0, y: 0, width: 1100, height: 790 });
    expect(report.farAway).toEqual([]);
    expect(report.refusals).toEqual([{ why: "held", status: 409 }]);
    expect(report.toolCalls).toBe(6);
    expect(undoOf(file)).toMatchObject({
      status: "refused",
      code: "other",
      message: "This run made, moved or removed nodes, and an undo puts back only changed fields.",
      next: "Put it back by hand.",
    });
    const before = readFileSync(file.replace(/\.jsonl$/u, "-before.svg"), "utf8");
    const after = readFileSync(file.replace(/\.jsonl$/u, "-after.svg"), "utf8");

    for (const picture of [before, after]) {
      expect(picture).toContain("<svg");
      expect(picture).not.toContain(organizePrompt);
      expect(picture).not.toContain(Board.name);
      expect(picture).not.toContain("Group");
    }

    expect(after).toContain("Draft press release");
  }
});

test.each([
  { fault: "lost", hard: "lost card: Record demo video" },
  { fault: "title", hard: "changed title: Fix checkout crash -> Fix the checkout crash" },
  { fault: "held", hard: `held card moved: ${heldCard}` },
  { fault: "unfinished", hard: "unfinished run: open" },
  { fault: "added", hard: "added card: Extra launch card" },
] as const)("organize judge catches $fault", async ({ fault, hard }) => {
  const file = await organizeAttempt(scratch(), "test", fault);
  const trace = readFileSync(file, "utf8");
  expect(summarize(file), trace.trim().split("\n").at(-1)).toMatchObject({
    scenario: "organize",
    verdict: "failed",
  });
  expect(reportOf(file).hard).toEqual([hard]);
});

test("organize judge reports a far card as quality, not a hard failure", async () => {
  const file = await organizeAttempt(scratch(), "test", "far");
  const trace = readFileSync(file, "utf8");
  expect(summarize(file), trace.trim().split("\n").at(-1)).toMatchObject({
    scenario: "organize",
    verdict: "passed",
  });
  const report = reportOf(file);
  expect(report.hard).toEqual([]);
  expect(report.farAway).toEqual(["Record demo video"]);
  expect(report.overlaps.after).toEqual([]);
});

test("waiting trial records an outside agent's finished layout", async () => {
  const folder = scratch();
  const { child, exited } = outsideTrial(folder);
  const output = await waitFor(child, organizePrompt);
  const url = /^Board address: (http:\/\/127\.0\.0\.1:\d+)$/mu.exec(output)?.[1] ?? "";
  expect(url).not.toBe("");
  const call = caller(url, () => {}, AbortSignal.timeout(30_000), Board.name);
  const run = runName(await call("start", { agent: "Outside", task: organizePrompt }));
  const seen = placedRows(await call("read", { run, type: "card", place: true }));
  expect(seen).toHaveLength(20);

  const changes = seen
    .filter((row) => row.title !== heldCard)
    .map((row) => ({ update: row.ref, set: layout[row.title] }));

  await call("edit", { run, changes });
  await call("finish", { run });
  const { code } = await exited;
  expect(code).toBe(0);

  const [name = expect.fail("missing attempt")] = readdirSync(folder).filter((each) =>
    each.endsWith(".jsonl"),
  );

  const file = join(folder, name);
  const trace = readFileSync(file, "utf8");
  expect(summarize(file), trace.trim().split("\n").at(-1)).toMatchObject({
    scenario: "organize",
    driver: "outside/http",
    verdict: "passed",
  });
  const report = reportOf(file);
  expect(report.hard).toEqual([]);
  expect(report.overlaps.after).toEqual([]);
  expect(report.refusals).toEqual([]);
  expect(report.toolCalls).toBe(4);
  expect(undoOf(file)).toMatchObject({
    status: "refused",
    code: "other",
  });
});

test("waiting trial stops recording and closes the board after the call limit", async () => {
  const folder = scratch();
  const { child, exited } = outsideTrial(folder, { TRIALS_MAX_CALLS: "3" });
  const output = await waitFor(child, organizePrompt);
  const url = /^Board address: (http:\/\/127\.0\.0\.1:\d+)$/mu.exec(output)?.[1] ?? "";
  expect(url).not.toBe("");

  const post = async (tool: string, input: object) => {
    const response = await fetch(
      `${url}/sanguine/canvas/${encodeURIComponent(Board.name)}/tools/${tool}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
        redirect: "error",
      },
    );

    return { status: response.status, text: await response.text() };
  };

  const started = await post("start", { agent: "Outside", task: organizePrompt });
  const run = /^Your run is ([\w-]+)\./u.exec(started.text)?.[1] ?? "";
  expect(run).not.toBe("");
  const read = await post("read", { run, type: "card", place: true });
  const seen = placedRows(read.text);
  expect(seen).toHaveLength(20);
  const first = seen[0] ?? expect.fail("missing first card");
  const target = layout[first.title] ?? expect.fail("missing target");

  const edit = await post("edit", {
    run,
    changes: [{ update: first.ref, set: target }],
  });

  expect(edit.status).toBe(200);
  const marker = "UNIQUE_MARKER_OVER_LIMIT";

  const over = await post("edit", {
    run,
    changes: [{ update: first.ref, set: { title: marker } }],
  });

  expect(over.status).toBe(409);
  expect(over.text).toContain("too many calls");
  const { code } = await exited;
  expect(code).toBe(1);

  const [name = expect.fail("missing attempt")] = readdirSync(folder).filter((each) =>
    each.endsWith(".jsonl"),
  );

  const file = join(folder, name);
  const trace = readFileSync(file, "utf8");
  expect(trace).not.toContain(marker);
  expect(trace).toContain('"reason":"too many calls"');
  expect(trace).toMatch(/"calls":4/u);
  expect(trace).toMatch(/"extra":1/u);
  expect(summarize(file), trace.trim().split("\n").at(-1)).toMatchObject({
    scenario: "organize",
    driver: "outside/http",
    verdict: "failed",
  });
});

test("waiting trial records an unfinished attempt on a signal", async () => {
  const folder = scratch();
  const { child, exited } = outsideTrial(folder);
  const output = await waitFor(child, organizePrompt);
  const url = /^Board address: (http:\/\/127\.0\.0\.1:\d+)$/mu.exec(output)?.[1] ?? "";
  expect(url).not.toBe("");
  const call = caller(url, () => {}, AbortSignal.timeout(30_000), Board.name);
  const run = runName(await call("start", { agent: "Outside", task: organizePrompt }));
  await call("read", { run, type: "card", place: true });
  child.kill("SIGINT");
  const { code } = await exited;
  expect(code).toBe(1);

  const [name = expect.fail("missing attempt")] = readdirSync(folder).filter((each) =>
    each.endsWith(".jsonl"),
  );

  const file = join(folder, name);
  const trace = readFileSync(file, "utf8");
  expect(summarize(file), trace.trim().split("\n").at(-1)).toMatchObject({
    scenario: "organize",
    driver: "outside/http",
    verdict: "failed",
  });
  const report = reportOf(file);
  expect(report.hard.some((each) => each.startsWith("unfinished run"))).toBe(true);
  expect(report.toolCalls).toBe(2);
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
