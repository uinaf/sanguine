import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { looseTuple, parse } from "valibot";

import { Inside, type Order } from "./orders.ts";
import { reservePort } from "./port.ts";
import type { SyncCounter } from "./syncs.ts";
import type { How } from "./world.ts";

const startLimitMs = 30_000;
const holdLimitMs = 30_000;

export type Server = {
  readonly port: number;
  readonly start: () => Promise<void>;
  /** Asks it to stop, as a deploy does, and waits for its end. */
  readonly stop: () => Promise<void>;
  readonly pass: (ms: number) => Promise<Inside>;
  /** Gives garbage back, starts a new peak, and then looks. */
  readonly settle: () => Promise<Inside>;
  /** From now on, edits of the tabs wait in front of the server. */
  readonly hold: () => Promise<void>;
  /** Resolves when exactly this many edits wait. */
  readonly holds: (messages: number) => Promise<void>;
  /** Gives the server all of them, in the order in which they came and without a pause between them. */
  readonly release: () => Promise<void>;
  /** What all its processes did until now. */
  readonly look: () => Promise<Inside>;
  readonly isRunning: () => boolean;
  readonly kill: () => void;
};

/** What an ended process did, and what the one after it did until now. */
export const addUp = (before: Inside, now: Inside): Inside => ({
  ...now,
  allocations: before.allocations + now.allocations,
  peakKiB: Math.max(before.peakKiB, now.peakKiB),
  rows: before.rows + now.rows,
  transactions: before.transactions + now.transactions,
  load: {
    ...now.load,
    cpuMs: before.load.cpuMs + now.load.cpuMs,
    peakKiB: Math.max(before.load.peakKiB, now.load.peakKiB),
  },
});

/** The lab's own server in its own process, with `before.ts` loaded before it. */
export async function newServer(
  folder: string,
  syncs: SyncCounter,
  takesSnapshots: boolean,
  how: How,
): Promise<Server> {
  const { port } = await reservePort();
  const last = join(folder, "last.json");
  let child: ChildProcess | undefined;

  let before: Inside = {
    ...{ allocations: 0, peakKiB: 0, rows: 0, transactions: 0, clockMs: 0, held: 0 },
    load: { cpuMs: 0, keptKiB: 0, peakKiB: 0 },
  };

  let starts = 0;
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

  async function pass(passMs: number, more: Partial<Order> = {}): Promise<Inside> {
    if (child === undefined) {
      return before;
    }

    requireRunning();

    const answer = once(child, "message", { signal: ended.signal });

    child.send({ passMs, collect: false, ...more } satisfies Order);

    const [now] = parse(looseTuple([Inside]), await answer);

    return addUp(before, now);
  }

  return {
    port,
    pass: (ms) => pass(ms),
    settle: () => {
      before = { ...before, load: { ...before.load, peakKiB: 0 } };

      return pass(0, { collect: true });
    },
    hold: async () => {
      await pass(0, { hold: true });
    },
    holds: async (messages) => {
      const late = AbortSignal.timeout(holdLimitMs);

      for (let { held } = await pass(0); held !== messages; { held } = await pass(0)) {
        if (held > messages || late.aborted) {
          throw new Error(`${held} edits wait in front of the server, not ${messages}`);
        }
      }
    },
    release: async () => {
      await pass(0, { hold: false });
    },
    look: () => pass(0),
    isRunning: () => child !== undefined,
    start: async () => {
      starts += 1;

      const next = spawn(
        process.execPath,
        [
          ...["--import", pathToFileURL(join(import.meta.dirname, "before.ts")).href],
          join(import.meta.dirname, "../server.ts"),
        ],
        {
          stdio: ["pipe", "inherit", "pipe", "ipc"],
          env: {
            ...process.env,
            SANGUINE_POSTGRES: undefined,
            ...syncs.env,
            BENCH_LAST: last,
            BENCH_HOW: how,
            BENCH_START: String(starts),
            SANGUINE_CHECKOUT: "bench",
            SANGUINE_BARE: "on",
            SANGUINE_PORT: String(port),
            SANGUINE_STORAGE: folder,
            SANGUINE_SNAPSHOTS: takesSnapshots ? "on" : "off",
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

      const late = AbortSignal.timeout(startLimitMs);
      const asked = () => fetch(`http://127.0.0.1:${port}/health`, { signal: late });

      while (!(await asked().catch(() => undefined))?.ok) {
        if (next.exitCode !== null || late.aborted) {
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
