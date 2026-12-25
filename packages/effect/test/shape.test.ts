import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { defineAgent } from "@sanguine.build/client/agent";
import { postgres } from "@sanguine.build/journal/postgres";
import { openSqliteClients, openSqliteJournal } from "@sanguine.build/journal/sqlite";
import type { Storage } from "@sanguine.build/journal/storage";
import { startLocalServer } from "@sanguine.build/server";
import { Effect, Exit, Layer, Scope } from "effect";
import pg from "pg";
import { createServer } from "vite";
import { expect, onTestFinished, test } from "vite-plus/test";

import { startCluster } from "../../journal/test/cluster.ts";
import { freePort } from "../../server/test/harness.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { tools } from "../../../tools/toolchain.ts";
import { defineAgent as defineEffectAgent } from "../src/effect.ts";
import { LocalServer } from "../src/server.ts";
import { Plan, Task } from "./shape/plan.ts";

const planner = defineAgent(Plan, {
  name: "Planner",
  task: "Move every task one week later",
  run: async (plan) => {
    for (const task of plan.list(Task)) await plan.edit(Task.update(task, { week: task.week + 1 }));
  },
});

const effectPlanner = defineEffectAgent(Plan, {
  name: "Planner",
  task: "Move every task one week later",
  run: Effect.fn(function* (plan) {
    for (const task of yield* plan.list(Task)) yield* plan.edit(Task.update(task, { week: task.week + 1 }));
  }),
});

const page = () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "shape-"));
  return (upgrades: import("node:http").Server) =>
    createServer({
      ...{ root: join(import.meta.dirname, "shape"), configFile: false, logLevel: "error" as const },
      ...{ appType: "mpa" as const, cacheDir },
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, ws: { server: upgrades } },
    });
};

let commits = 0;
let closed = 0;

/** Stands for a journal that an app wrote. */
const mine = (file: string): Storage => ({
  name: "My own store",
  open: async ({ newHistory }) => {
    const database = new DatabaseSync(file);
    database.exec("PRAGMA synchronous = FULL; PRAGMA fullfsync = ON; PRAGMA foreign_keys = ON;");
    const journal = openSqliteJournal(database, newHistory);
    database.exec("PRAGMA journal_mode = WAL");
    return {
      journal: { ...journal, commit: (batch) => { commits += 1; return journal.commit(batch); } },
      clients: openSqliteClients(database),
      close: async () => { closed += 1; database.close(); },
    };
  },
});

async function newStorage(kind: string): Promise<{ storage: Storage } | { file: string }> {
  const file = join(mkdtempSync(join(tmpdir(), "shape-")), "canvas.db");
  if (kind === "file") return { file };
  if (kind === "own") return { storage: mine(file) };
  const cluster = await startCluster(tools.postgres);
  onTestFinished(() => cluster.stop());
  const pool = new pg.Pool({ ...cluster.at(await cluster.newDatabase()), connectionTimeoutMillis: 5000, statement_timeout: 8000 });
  onTestFinished(() => pool.end());
  return { storage: postgres(pool) };
}

test.each(["promise", "effect"].flatMap((sdk) => ["file", "postgres", "own"].map((kind) => [sdk, kind] as const)))("%s on %s", async (sdk, kind) => {
  const place = await newStorage(kind);
  const port = await freePort();
  const [commitsBefore, closedBefore] = [commits, closed];
  let end: () => Promise<void>;
  if (sdk === "promise") {
    const server = await startLocalServer({ canvases: [Plan], agents: [planner], port, page: page(), ...place });
    end = async () => { await server[Symbol.asyncDispose](); };
  } else {
    const scope = await Effect.runPromise(Scope.make());
    await Effect.runPromise(Layer.buildWithScope(LocalServer.layer({ canvases: [Plan], agents: [effectPlanner], port, page: page(), ...place }), scope));
    end = () => Effect.runPromise(Scope.close(scope, Exit.void));
  }
  onTestFinished(() => end());
  const browser = await launchBrowser();
  onTestFinished(() => browser.close());
  const tab = await browser.newPage();
  const wrong: Array<string> = [];
  tab.on("pageerror", (error) => wrong.push(String(error)));
  await tab.goto(`http://localhost:${port}/${sdk}.html`);
  await expect.poll(() => tab.title()).toBe("ready");
  await tab.click("#add");
  await expect.poll(() => tab.textContent("#cards")).toBe("a:10 b:10 c:10");
  await tab.waitForTimeout(300);
  await tab.click("#start");
  await expect.poll(() => tab.textContent("#cards")).toBe("a:11 b:11 c:11");
  await expect.poll(() => tab.textContent("#runs")).toContain("Planner, for you: Move every task");
  await expect.poll(() => tab.isDisabled("#runs button:first-of-type")).toBe(true);
  await tab.click("#runs button:last-of-type");
  await expect.poll(() => tab.textContent("#cards")).toBe("a:10 b:10 c:10");
  await expect.poll(() => tab.textContent("#runs")).toContain("Undone. 0 later changes stay");
  expect(wrong).toEqual([]);
  if (kind === "own") { await end(); expect([commits > commitsBefore, closed]).toEqual([true, closedBefore + 1]); }
}, 120_000);

test("types", () => {
  const no = () => {
    // @ts-expect-error both a file and a storage
    void startLocalServer({ canvases: [Plan], file: "x", storage: mine("x") });
    // @ts-expect-error both a file and a storage
    void LocalServer.launch({ canvases: [Plan], file: "x", storage: mine("x") });
  };
  expect(no).toBeTypeOf("function");
});
