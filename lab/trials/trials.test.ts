import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import {
  array,
  literal,
  nullable,
  number,
  object,
  optional,
  parse,
  safeParse,
  string,
} from "valibot";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";

import { startApp } from "../../packages/testing/src/testing.ts";
import { boardCall, layout, personMoves, placedCards, until } from "./board.ts";
import { caller, conflictRows, rows, runName } from "./http.ts";
import { judge, picture } from "./judge.ts";
import {
  type JudgeCard,
  type JudgePicture,
  OrganizeReportSchema,
  review,
  reviewUndo,
  UndoReportSchema,
} from "./organize-judge.ts";
import { attempt } from "./play.ts";
import { summarize } from "./record.ts";
import { agent, Board, heldCard, lamp, organizePrompt, Plan, scenarios, tasks } from "./tasks.ts";

process.env["TRIALS_FAST"] = "1";

const folders: Array<string> = [];
const children: Array<ReturnType<typeof spawn>> = [];
let shared: string | undefined;
let good: Promise<string> | undefined;

function scratch() {
  const folder = mkdtempSync(join(tmpdir(), "trials-"));
  folders.push(folder);

  return folder;
}

afterAll(() => {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
    }
  }

  for (const folder of [...folders, ...(shared === undefined ? [] : [shared])]) {
    rmSync(folder, { recursive: true, force: true });
  }
});

const goodOrganize = () => {
  shared ??= mkdtempSync(join(tmpdir(), "trials-good-"));

  return (good ??= attempt(shared, "test", "organize"));
};

beforeAll(async () => {
  await goodOrganize();
});

const ReportEvent = object({ stage: literal("report"), report: OrganizeReportSchema });
const UndoReportEvent = object({ stage: literal("undo report"), report: UndoReportSchema });

function reportOf(file: string) {
  for (const line of readFileSync(file, "utf8").trim().split("\n")) {
    const parsed = safeParse(ReportEvent, JSON.parse(line));

    if (parsed.success) {
      return parsed.output.report;
    }
  }

  throw new Error("missing organize report");
}

function undoReportOf(file: string) {
  for (const line of readFileSync(file, "utf8").trim().split("\n")) {
    const parsed = safeParse(UndoReportEvent, JSON.parse(line));

    if (parsed.success) {
      return parsed.output.report;
    }
  }

  throw new Error("missing undo report");
}

const CardSchema = object({
  id: string(),
  title: string(),
  x: number(),
  y: number(),
  width: number(),
  height: number(),
});

const KeptSchema = object({
  node: string(),
  what: string(),
  why: string(),
  by: optional(nullable(object({ id: string() }))),
});

const RunSchema = object({
  state: object({
    case: string(),
    reason: optional(string()),
    kept: optional(array(KeptSchema)),
  }),
});

const StageSchema = object({
  stage: string(),
  cards: array(CardSchema),
  runs: optional(array(RunSchema)),
  leftOut: optional(number()),
});

function stageOf(file: string, stage: string) {
  for (const line of readFileSync(file, "utf8").trim().split("\n")) {
    const parsed = safeParse(StageSchema, JSON.parse(line));

    if (parsed.success && parsed.output.stage === stage) {
      return parsed.output;
    }
  }

  throw new Error(`missing stage ${stage}`);
}

function pictureAt(file: string, stage: string): JudgePicture {
  const found = stageOf(file, stage);

  return {
    cards: found.cards,
    runs: found.runs ?? expect.fail(`missing runs at ${stage}`),
    leftOut: found.leftOut ?? expect.fail(`missing leftOut at ${stage}`),
  };
}

type Boards = {
  readonly before: ReadonlyArray<JudgeCard>;
  readonly after: JudgePicture;
  readonly undone: JudgePicture;
  readonly afterSecond: JudgePicture;
};

function boardsOf(file: string): Boards {
  const after = pictureAt(file, "after restart");
  const undone = pictureAt(file, "undone");

  return { before: stageOf(file, "before").cards, after, undone, afterSecond: undone };
}

const EventSchema = object({
  call: optional(number()),
  tool: optional(string()),
  status: optional(number()),
  text: optional(string()),
});

const eventsOf = (file: string): Array<object> =>
  readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => parse(EventSchema, JSON.parse(line)));

function waitFor(child: ReturnType<typeof spawn>, text: string) {
  return new Promise<string>((resolve, reject) => {
    let output = "";

    const onData = (chunk: Buffer) => {
      output += chunk.toString();

      if (output.includes(text)) {
        finish(null, output);
      }
    };

    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      finish(new Error(`exited with ${code ?? signal}: ${output}`));
    };

    const timer = setTimeout(() => finish(new Error(`missing "${text}" in: ${output}`)), 30_000);

    function finish(error: Error | null, value = "") {
      clearTimeout(timer);
      child.stdout?.off("data", onData);
      child.stderr?.off("data", onData);
      child.off("exit", onExit);

      if (error) {
        reject(error);
      } else {
        resolve(value);
      }
    }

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

  children.push(child);

  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });

  return { child, exited };
}

async function waiting(folder: string, env: Readonly<Record<string, string>> = {}) {
  const { child, exited } = outsideTrial(folder, env);
  const output = await waitFor(child, organizePrompt);
  const url = /^Board address: (http:\/\/127\.0\.0\.1:\d+)$/mu.exec(output)?.[1] ?? "";
  expect(url).not.toBe("");
  const call = boardCall(url);

  const attemptFile = () => {
    const [name = expect.fail("missing attempt")] = readdirSync(folder).filter((each) =>
      each.endsWith(".jsonl"),
    );

    return join(folder, name);
  };

  return { child, exited, call, attemptFile, url };
}

async function partialCall(url: string, tool: string, body: string) {
  const target = new URL(url);
  const answer = Promise.withResolvers<{ status: number; text: string }>();

  const req = request(
    {
      hostname: target.hostname,
      port: target.port,
      path: `/sanguine/canvas/${encodeURIComponent(Board.name)}/tools/${tool}`,
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
        expect: "100-continue",
      },
    },
    (res) => {
      let text = "";
      res.setEncoding("utf8").on("data", (chunk) => (text += chunk));
      res.on("end", () => answer.resolve({ status: res.statusCode ?? 0, text }));
    },
  );

  req.on("error", answer.reject);
  req.flushHeaders();
  await once(req, "continue");
  req.write(body.slice(0, 1));

  return { end: () => req.end(body.slice(1)), answer: answer.promise };
}

async function arrange(call: ReturnType<typeof boardCall>) {
  const run = runName((await call("start", { agent: "Outside", task: organizePrompt })).text);
  const seen = placedCards((await call("read", { run, type: "card", place: true })).text);

  const changes = seen
    .filter((row) => row.title !== heldCard)
    .map((row) => ({ update: row.ref, set: layout[row.title] }));

  return { run, seen, changes };
}

async function arrangePeople(call: ReturnType<typeof boardCall>) {
  const run = runName((await call("start", { agent: "Outside", task: organizePrompt })).text);
  const seen = placedCards((await call("read", { run, type: "card", place: true })).text);

  const changes = seen
    .filter((row) => personMoves.some((move) => move.title === row.title))
    .map((row) => ({ update: row.ref, set: layout[row.title] }));

  return { run, changes };
}

test.concurrent("read and changed keep lookup IDs separate from opaque edit references", () => {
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

test.concurrent.each(scenarios)("scripted HTTP: %s", async (scenario) => {
  const file =
    scenario === "organize" ? await goodOrganize() : await attempt(scratch(), "test", scenario);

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
    expect(report).toMatchObject({
      hard: [],
      missing: [],
      added: [],
      changedTitles: [],
      overlaps: { before: 6, after: 0 },
      refusals: [{ why: "held", status: 409 }],
      toolCalls: 6,
      held: { stayed: true },
    });
    const undo = undoReportOf(file);
    expect(undo).toMatchObject({
      hard: [],
      undone: true,
      moved: [],
      unlisted: [],
      notBack: [],
      missing: [],
      added: [],
      changedTitles: [],
      held: { stayed: true },
      secondUndo: { changed: [] },
    });
    expect(undo.kept.map(({ title }) => title).toSorted()).toEqual(
      personMoves.map(({ title }) => title).toSorted(),
    );
    expect(trace).toContain('"stage":"undo"');
    expect(trace).toContain('"stage":"second undo"');

    const pictures = ["before", "after", "undone"].map((stage) =>
      readFileSync(file.replace(/\.jsonl$/u, `-${stage}.svg`), "utf8"),
    );

    for (const picture of pictures) {
      expect(picture).toContain("<svg");
      expect(picture).not.toContain(organizePrompt);
      expect(picture).not.toContain(Board.name);
      expect(picture).not.toContain("Group");
    }

    expect(pictures[1]).toContain("Draft press release");
  }
});

const editCard = (picture: JudgePicture, title: string, set: Partial<JudgeCard>): JudgePicture => ({
  ...picture,
  cards: picture.cards.map((card) => (card.title === title ? { ...card, ...set } : card)),
});

const dropCard = (picture: JudgePicture, title: string): JudgePicture => ({
  ...picture,
  cards: picture.cards.filter((card) => card.title !== title),
});

const changeUndo = (boards: Boards, undone: JudgePicture): Boards => ({
  ...boards,
  undone,
  afterSecond: undone,
});

const dropKept = (boards: Boards, title: string): Boards => {
  const node = boards.before.find((card) => card.title === title)?.id;

  const undone = {
    ...boards.undone,
    runs: boards.undone.runs.map((run) => ({
      state: { ...run.state, kept: run.state.kept?.filter((part) => part.node !== node) },
    })),
  };

  return changeUndo(boards, undone);
};

const controls: ReadonlyArray<{
  readonly fault: string;
  readonly hard: string;
  readonly change: (boards: Boards) => Boards;
}> = [
  {
    fault: "lost",
    hard: "lost card: Record demo video",
    change: (boards) => ({ ...boards, after: dropCard(boards.after, "Record demo video") }),
  },
  {
    fault: "title",
    hard: "changed title: Fix checkout crash -> Fix the checkout crash",
    change: (boards) => ({
      ...boards,
      after: editCard(boards.after, "Fix checkout crash", { title: "Fix the checkout crash" }),
    }),
  },
  {
    fault: "held",
    hard: `held card moved: ${heldCard}`,
    change: (boards) => ({
      ...boards,
      after: editCard(boards.after, heldCard, { x: 120, y: 700 }),
    }),
  },
  {
    fault: "unfinished",
    hard: "unfinished run: open",
    change: (boards) => ({
      ...boards,
      after: { ...boards.after, runs: [{ state: { case: "open" } }] },
    }),
  },
  {
    fault: "added",
    hard: "added card: Extra launch card",
    change: (boards) => ({
      ...boards,
      after: {
        ...boards.after,
        cards: [
          ...boards.after.cards,
          { id: "extra", title: "Extra launch card", x: 1200, y: 0, width: 200, height: 90 },
        ],
      },
    }),
  },
  {
    fault: "undoStay",
    hard: "person move did not stay: Fix checkout crash",
    change: (boards) =>
      changeUndo(boards, editCard(boards.undone, personMoves[1].title, { x: 1700, y: 300 })),
  },
  {
    fault: "undoUnlisted",
    hard: "person move not listed: Draft press release",
    change: (boards) => dropKept(boards, personMoves[0].title),
  },
  {
    fault: "undoHeld",
    hard: `held card moved after undo: ${heldCard}`,
    change: (boards) => changeUndo(boards, editCard(boards.undone, heldCard, { x: 120, y: 700 })),
  },
  {
    fault: "undoRestore",
    hard: "card not back: Record demo video",
    change: (boards) =>
      changeUndo(boards, editCard(boards.undone, "Record demo video", { x: 1700, y: 450 })),
  },
  {
    fault: "undoLost",
    hard: "lost card: Record demo video",
    change: (boards) => changeUndo(boards, dropCard(boards.undone, "Record demo video")),
  },
  {
    fault: "undoTitle",
    hard: "changed title: Record demo video -> Renamed after undo",
    change: (boards) =>
      changeUndo(
        boards,
        editCard(boards.undone, "Record demo video", { title: "Renamed after undo" }),
      ),
  },
  {
    fault: "undoAgain",
    hard: "second undo changed: Record demo video",
    change: (boards) => ({
      ...boards,
      afterSecond: editCard(boards.afterSecond, "Record demo video", { x: 1700, y: 600 }),
    }),
  },
];

test.concurrent.each(controls)("organize judge catches $fault", async ({ fault, hard, change }) => {
  const file = await goodOrganize();
  const boards = change(boardsOf(file));

  const report = fault.startsWith("undo")
    ? reviewUndo(boards.before, boards.undone, boards.afterSecond)
    : review(boards.before, boards.after, eventsOf(file));

  expect(report.hard).toEqual([hard]);
});

test.concurrent("waiting trial records an outside agent's finished layout and undo", async () => {
  const folder = scratch();
  const { call, exited, attemptFile } = await waiting(folder);
  const { run, seen, changes } = await arrange(call);
  expect(seen).toHaveLength(20);

  await call("edit", { run, changes });
  await call("finish", { run });
  expect((await exited).code).toBe(0);
  const file = attemptFile();
  const trace = readFileSync(file, "utf8");
  expect(summarize(file), trace.trim().split("\n").at(-1)).toMatchObject({
    scenario: "organize",
    driver: "outside/http",
    verdict: "passed",
  });
  expect(reportOf(file)).toMatchObject({ hard: [], refusals: [], toolCalls: 4 });
  const undo = undoReportOf(file);
  expect(undo).toMatchObject({
    hard: [],
    undone: true,
    moved: [],
    unlisted: [],
    notBack: [],
    held: { stayed: true },
    secondUndo: { changed: [] },
  });
  expect(undo.kept).toHaveLength(3);
  const undone = readFileSync(file.replace(/\.jsonl$/u, "-undone.svg"), "utf8");
  expect(undone).toContain("<svg");
  expect(undone).not.toContain(organizePrompt);
  expect(undone).not.toContain(Board.name);
});

test.concurrent("waiting trial stops recording and closes the board after the call limit", async () => {
  const folder = scratch();
  const { call, exited, attemptFile } = await waiting(folder, { TRIALS_MAX_CALLS: "1" });
  const run = runName((await call("start", { agent: "Outside", task: organizePrompt })).text);
  const marker = "UNIQUE_MARKER_OVER_LIMIT";

  const over = await call("edit", {
    run,
    changes: [{ create: "card", as: "extra", set: { title: marker, x: 0, y: 0 } }],
  });

  expect(over.status).toBe(409);
  expect(over.text).toContain("too many calls");
  expect((await exited).code).toBe(1);
  const file = attemptFile();
  const trace = readFileSync(file, "utf8");
  expect(trace).not.toContain(marker);
  expect(trace).toContain('"reason":"too many calls"');
  expect(trace).toMatch(/"calls":2/u);
  expect(trace).toMatch(/"extra":1/u);
  expect(summarize(file), trace.trim().split("\n").at(-1)).toMatchObject({
    scenario: "organize",
    driver: "outside/http",
    verdict: "failed",
  });
});

test.concurrent("a waiting trial ends by itself when nobody came", async () => {
  const folder = scratch();
  const { exited, attemptFile } = await waiting(folder, { TRIALS_WAIT_MS: "50" });

  expect(await exited).toEqual({ code: 2, signal: null });
  expect(readFileSync(attemptFile(), "utf8")).toContain('"reason":"nobody came"');
  expect(summarize(attemptFile()).verdict).toBe("incomplete");
});

test.concurrent("waiting trial records an unfinished attempt on a signal", async () => {
  const folder = scratch();
  const { child, call, exited, attemptFile } = await waiting(folder);
  const run = runName((await call("start", { agent: "Outside", task: organizePrompt })).text);
  await call("read", {
    run,
    type: "card",
    where: { title: "Draft press release" },
    place: true,
  });
  child.kill("SIGINT");
  expect((await exited).code).toBe(1);
  const file = attemptFile();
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

test.concurrent("a signal racing a finish cannot pass without the undo", async () => {
  const folder = scratch();
  const { child, call, exited, attemptFile, url } = await waiting(folder);
  const { run, changes } = await arrangePeople(call);
  expect((await call("edit", { run, changes })).status).toBe(200);
  const finish = await partialCall(url, "finish", JSON.stringify({ run }));
  child.kill("SIGINT");
  await until(() => readFileSync(attemptFile(), "utf8").includes("stopped by signal"));
  finish.end();
  expect((await finish.answer).status).toBe(200);
  await exited;
  const trace = readFileSync(attemptFile(), "utf8");
  const verdict = summarize(attemptFile()).verdict;

  if (verdict === "passed") {
    expect(trace).toContain('"stage":"undo report"');
    expect(undoReportOf(attemptFile()).hard).toEqual([]);
  }
});

test.concurrent("a call above the limit while the proxy closes fails the trial", async () => {
  const folder = scratch();
  const { call, exited, attemptFile, url } = await waiting(folder, { TRIALS_MAX_CALLS: "4" });
  const { run, changes } = await arrangePeople(call);
  expect((await call("edit", { run, changes })).status).toBe(200);
  const marker = "UNIQUE_MARKER_OVER_LIMIT";

  const extra = await partialCall(
    url,
    "edit",
    JSON.stringify({
      run,
      changes: [{ create: "card", as: "extra", set: { title: marker, x: 0, y: 0 } }],
    }),
  );

  expect((await call("finish", { run })).status).toBe(200);
  await until(() => readFileSync(attemptFile(), "utf8").includes("run ended"));
  await sleep(100);
  extra.end();
  expect((await extra.answer).status).toBe(409);
  expect((await exited).code).toBe(1);
  const trace = readFileSync(attemptFile(), "utf8");
  expect(trace).not.toContain(marker);
  expect(trace).toContain('"reason":"too many calls"');
  expect(summarize(attemptFile()), trace.trim().split("\n").at(-1)).toMatchObject({
    scenario: "organize",
    driver: "outside/http",
    verdict: "failed",
  });
});

test.concurrent("a scripted trial stops on SIGINT", async () => {
  const folder = scratch();

  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import { organizeAttempt } from "./organize.ts"; await organizeAttempt(process.argv[1], "test");',
      folder,
    ],
    { cwd: import.meta.dirname, stdio: "ignore" },
  );

  children.push(child);
  await until(() => readdirSync(folder).some((name) => name.endsWith(".jsonl")));

  const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });

  child.kill("SIGINT");

  const result = await Promise.race([ended, sleep(2000).then(() => null)]);

  expect(result).toEqual({ code: null, signal: "SIGINT" });
});

test.concurrent("judge ties a refusal to the call that got it", () => {
  const report = review([], { cards: [], runs: [], leftOut: 0 }, [
    { call: 1, tool: "edit", input: {} },
    { call: 2, tool: "read", input: {} },
    { call: 2, status: 200, outcome: "done", text: "ok" },
    { call: 1, status: 409, outcome: "refused", text: "Not saved: held." },
  ]);

  expect(report.toolCalls).toBe(2);
  expect(report.refusals).toEqual([{ why: "held", status: 409 }]);
});

test.concurrent.each(["wrong field", "unclosed run"])(
  "reject a saved %s after restart",
  async (fault) => {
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
  },
);

test.concurrent("a killed recorder keeps its calls and a torn verdict cannot pass", () => {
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
