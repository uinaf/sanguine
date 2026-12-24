import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { looseTuple, number, object, parse } from "valibot";

import { Inside } from "./orders.ts";
import type { SyncCounter } from "./syncs.ts";

const startLimitMs = 30_000;

export type Server = {
  readonly port: number;
  readonly start: () => Promise<void>;
  /** Asks it to stop, as a deploy does, and waits for its end. */
  readonly stop: () => Promise<void>;
  readonly pass: (ms: number) => Promise<Inside>;
  /** Gives garbage back, starts a new peak, and then looks. */
  readonly settle: () => Promise<Inside>;
  /** What all its processes did until now. */
  readonly look: () => Promise<Inside>;
  readonly isRunning: () => boolean;
  readonly kill: () => void;
};

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");

  await once(probe, "listening");

  const { port } = parse(object({ port: number() }), probe.address());

  probe.close();
  await once(probe, "close");

  return port;
}

/** What an ended process did, and what the one after it did until now. */
export const addUp = (before: Inside, now: Inside): Inside => ({
  ...now,
  allocations: before.allocations + now.allocations,
  peakKiB: Math.max(before.peakKiB, now.peakKiB),
  rows: before.rows + now.rows,
  load: {
    ...now.load,
    cpuMs: before.load.cpuMs + now.load.cpuMs,
    peakKiB: Math.max(before.load.peakKiB, now.load.peakKiB),
  },
});

/** The lab's own server in its own process, with `inside.ts` loaded before it. */
export async function newServer(folder: string, syncs: SyncCounter): Promise<Server> {
  const port = await freePort();
  const last = join(folder, "last.json");
  let child: ChildProcess | undefined;

  let before: Inside = {
    ...{ allocations: 0, peakKiB: 0, rows: 0, clockMs: 0 },
    load: { cpuMs: 0, keptKiB: 0, peakKiB: 0 },
  };

  let problems = "";
  let ended = new AbortController();

  function requireQuiet(): void {
    if (problems !== "") {
      throw new Error(`the server reported a problem:\n${problems.trim()}`);
    }
  }

  function requireRunning(): void {
    requireQuiet();
    ended.signal.throwIfAborted();
  }

  async function pass(passMs: number, collect = false): Promise<Inside> {
    if (child === undefined) {
      return before;
    }

    requireRunning();

    const answer = once(child, "message", { signal: ended.signal });

    child.send({ passMs, collect });

    const [now] = parse(looseTuple([Inside]), await answer);

    return addUp(before, now);
  }

  return {
    port,
    pass: (ms) => pass(ms),
    settle: () => {
      before = { ...before, load: { ...before.load, peakKiB: 0 } };

      return pass(0, true);
    },
    look: () => pass(0),
    isRunning: () => child !== undefined,
    start: async () => {
      const next = spawn(
        process.execPath,
        [
          ...["--import", pathToFileURL(join(import.meta.dirname, "inside.ts")).href],
          join(import.meta.dirname, "../server.ts"),
        ],
        {
          stdio: ["pipe", "inherit", "pipe", "ipc"],
          env: {
            ...process.env,
            ...syncs.env,
            BENCH_LAST: last,
            SANGUINE_CHECKOUT: "bench",
            SANGUINE_PORT: String(port),
            SANGUINE_STORAGE: folder,
          },
        },
      );

      const over = new AbortController();

      next.stderr?.setEncoding("utf8").on("data", (text: string) => {
        problems += text;
      });
      next.once("exit", () => {
        over.abort(new Error("the server ended by itself"));
      });
      ended = over;
      child = next;

      const deadline = Date.now() + startLimitMs;

      while (!(await fetch(`http://127.0.0.1:${port}/health`).catch(() => undefined))?.ok) {
        if (next.exitCode !== null || Date.now() > deadline) {
          throw new Error(`the server did not start:\n${problems.trim()}`);
        }

        await sleep(10);
      }
    },
    stop: async () => {
      if (child === undefined) {
        return;
      }

      requireRunning();

      const exited = once(child, "exit");

      child.kill("SIGTERM");
      await exited;
      child = undefined;
      requireQuiet();

      const total = addUp(before, parse(Inside, JSON.parse(await readFile(last, "utf8"))));

      before = { ...total, nextMs: undefined, load: { ...total.load, keptKiB: 0 } };
    },
    kill: () => {
      child?.kill("SIGKILL");
    },
  };
}
