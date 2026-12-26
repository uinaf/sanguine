import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { array, number, object, parse, string } from "valibot";

import { openCloudflare } from "../../../packages/cloudflare/test/harness.ts";
import { reservePort } from "../../../packages/testing/src/port.ts";
import { startProcess } from "../../../packages/testing/src/process.ts";
import type { Door } from "./door.ts";
import { type Plan, personName } from "./load.ts";

export type Host = AsyncDisposable & {
  readonly title: string;
  readonly doors: ReadonlyArray<Door>;
  /** What the program printed since it began, also before a kill. */
  readonly said: () => string;
  /** `kill -9`, and the same files again. */
  readonly restart: () => Promise<void>;
  /** What the server had taken before the last restart. While it runs, nobody else can read its file. */
  readonly snapshots: () => string;
};

const Snapshots = array(object({ state: string(), position: number() }));

const ports = { first: 28_000, last: 31_999, each: 50 };

function readSnapshots(file: string): string {
  const base = new DatabaseSync(file, { readOnly: true });

  try {
    const all = parse(
      Snapshots,
      base
        .prepare("SELECT state, position FROM snapshot ORDER BY position")
        .all()
        .map((row) => ({ ...row })),
    );

    return all.map(({ state, position }) => `${state} at ${position}`).join(", ") || "none";
  } finally {
    base.close();
  }
}

export async function openNode(plan: Plan): Promise<Host> {
  await using parts = new AsyncDisposableStack();

  const folder = await mkdtemp(join(tmpdir(), "sanguine-crowd-"));

  parts.defer(() => rm(folder, { recursive: true, force: true }));

  const { port, free } = await reservePort(ports);

  parts.defer(free);

  let before = "";
  let snapshots = "none";

  const start = async () => {
    const running = startProcess(join(import.meta.dirname, "node-host.ts"), {
      ...{ cwd: folder, args: [JSON.stringify({ plan, port })], env: { NODE_NO_WARNINGS: "1" } },
    });

    await running.ready;

    return running;
  };

  let running = await start();

  const kill = async () => {
    running.kill("SIGKILL");
    await running.ended;
  };

  parts.defer(kill);

  const open = parts.move();

  return {
    title: `Node ${process.version} with SQLite`,
    doors: Array.from({ length: plan.people }, (_, at) => ({
      ...{ origin: `http://localhost:${port + at}`, headers: {} },
    })),
    said: () => `${before}${running.texts.output}${running.texts.problems}`,
    restart: async () => {
      await kill();
      before += `${running.texts.output}${running.texts.problems}`;
      snapshots = readSnapshots(join(folder, "canvas.db"));
      running = await start();
    },
    snapshots: () => snapshots,
    [Symbol.asyncDispose]: () => open.disposeAsync(),
  };
}

/** The server that Cloudflare publishes, on this computer. */
export async function openWorkerd(plan: Plan): Promise<Host> {
  await using parts = new AsyncDisposableStack();

  const { port, free } = await reservePort(ports);

  parts.defer(free);

  const server = await openCloudflare(port, join(import.meta.dirname, "worker.ts"), {
    processEnv: { SANGUINE_CROWD: JSON.stringify({ plan, port }) },
    memoryMb: 128,
  });

  parts.defer(server.stop);

  let before = "";
  let snapshots = "none";

  const open = parts.move();

  return {
    title: "workerd, one Durable Object with 128 MB",
    doors: Array.from({ length: plan.people }, (_, at) => ({
      ...{ origin: `http://localhost:${port}`, headers: { "x-person": personName(at) } },
    })),
    said: () => `${before}${server.said()}`,
    restart: async () => {
      await server.kill();
      before += server.said();

      const folder = join(server.folder, "disk", "canvas");
      const file = (await readdir(folder)).find((name) => /^[0-9a-f]+\.sqlite$/u.test(name));

      if (file === undefined) {
        throw new Error("the object left no file");
      }

      snapshots = readSnapshots(join(folder, file));
      await server.start();
    },
    snapshots: () => snapshots,
    [Symbol.asyncDispose]: () => open.disposeAsync(),
  };
}
