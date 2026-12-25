import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { CouldNotRun } from "../../../tools/exit.ts";
import { askHealth } from "../../../tools/lab-process.ts";
import { reservePort } from "../../bench/port.ts";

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
  readonly close: () => Promise<void>;
};

const hasEnded = (child: ChildProcess): boolean =>
  child.exitCode !== null || child.signalCode !== null;

/** The shipped lab server in its own process, behind a port that only the panel knows. */
export async function openLabServer(checkout: string, storage: string): Promise<LabServer> {
  const { port, free } = await reservePort();
  let running: ChildProcess | undefined;

  const isUp = async (): Promise<boolean> => (await askHealth(port)) === checkout;

  const kill = async (): Promise<void> => {
    const child = running;

    running = undefined;

    if (child !== undefined && !hasEnded(child)) {
      child.kill("SIGKILL");
      await once(child, "exit");
    }
  };

  return {
    ...{ port, isUp, kill, file: join(storage, "lab.db") },
    close: async () => {
      await kill();
      free();
    },
    start: async () => {
      if (running !== undefined && !hasEnded(running)) {
        return;
      }

      await mkdir(storage, { recursive: true });

      const child = spawn(process.execPath, [join(import.meta.dirname, "../../server.ts")], {
        stdio: ["pipe", "inherit", "inherit"],
        env: {
          ...process.env,
          SANGUINE_POSTGRES: undefined,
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
  };
}
