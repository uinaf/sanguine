import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { number, object, parse } from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import { askHealth } from "../../../tools/lab-process.ts";

const startLimitMs = 30_000;
const pollMs = 50;

export type LabServer = {
  readonly port: number;
  readonly file: string;
  /** Asks the server itself. A process that runs and does not answer is not up. */
  readonly isUp: () => Promise<boolean>;
  readonly start: () => Promise<void>;
  /** `kill -9`: the server gets no moment to finish anything. */
  readonly kill: () => Promise<void>;
};

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");

  await once(probe, "listening");

  const { port } = parse(object({ port: number() }), probe.address());

  probe.close();
  await once(probe, "close");

  return port;
}

const hasEnded = (child: ChildProcess): boolean =>
  child.exitCode !== null || child.signalCode !== null;

/** The shipped lab server in its own process, behind a port that only the panel knows. */
export async function openLabServer(checkout: string, storage: string): Promise<LabServer> {
  const port = await freePort();
  let running: ChildProcess | undefined;

  const isUp = async (): Promise<boolean> => (await askHealth(port)) === checkout;

  return {
    ...{ port, isUp, file: join(storage, "lab.db") },
    start: async () => {
      if (running !== undefined && !hasEnded(running)) {
        return;
      }

      await mkdir(storage, { recursive: true });

      const child = spawn(process.execPath, [join(import.meta.dirname, "../../server.ts")], {
        stdio: ["pipe", "inherit", "inherit"],
        env: {
          ...process.env,
          SANGUINE_CHECKOUT: checkout,
          SANGUINE_PORT: String(port),
          SANGUINE_STORAGE: storage,
        },
      });

      running = child;

      const deadline = Date.now() + startLimitMs;

      while (!(await isUp())) {
        if (hasEnded(child) || Date.now() > deadline) {
          throw new CouldNotRun("the lab server did not become ready");
        }

        await sleep(pollMs);
      }
    },
    kill: async () => {
      const child = running;

      running = undefined;

      if (child !== undefined && !hasEnded(child)) {
        child.kill("SIGKILL");
        await once(child, "exit");
      }
    },
  };
}
