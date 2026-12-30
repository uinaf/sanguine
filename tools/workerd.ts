import { type ChildProcess, type ChildProcessByStdio, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, type Writable } from "node:stream";

import { instance, literal, number, object, parse, string } from "valibot";

import { thisCheckout } from "./checkout.ts";
import { installedTool, tools } from "./toolchain.ts";

const startMs = 60_000;

const Listening = object({ event: literal("listen"), socket: string(), port: number() });

const killAtTheEnd = 'read -r _; kill -KILL "$1"';

type Running = {
  child: ChildProcess;
  killer: ChildProcessByStdio<Writable, null, null>;
  output: Readable;
  port: number;
};

export type Workerd = {
  /** Where its files are, also after a kill. It goes with `stop`. */
  readonly folder: string;
  readonly port: () => number;
  /** The running process, for a measurement. It changes with `start`. */
  readonly pid: () => number | undefined;
  /** What the Worker prints from now on. */
  readonly output: () => Readable;
  readonly start: () => Promise<void>;
  /** `kill -9`. The files stay. */
  readonly kill: () => Promise<void>;
  readonly stop: () => Promise<void>;
};

export async function waitFor(from: Readable, pattern: RegExp): Promise<string> {
  let heard = "";

  for (;;) {
    const found = pattern.exec(heard)?.[0];

    if (found !== undefined) {
      return found;
    }

    const chunks = await once(from, "data", { signal: AbortSignal.timeout(startMs) });

    heard += chunks.join("");
  }
}

/**
 * The server that Cloudflare publishes, on this computer. `files` stand beside its `config.capnp`, and
 * an empty folder `disk` does too.
 */
export async function startWorkerd(
  files: Readonly<Record<string, string | Uint8Array>>,
): Promise<Workerd> {
  const program = join(installedTool(thisCheckout().root, tools.workerd), "bin/workerd");
  const folder = await mkdtemp(join(tmpdir(), "sanguine-workerd-"));

  await mkdir(join(folder, "disk"));

  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(folder, name), content);
  }

  async function start(): Promise<Running> {
    const child = spawn(program, ["serve", "--experimental", "--control-fd=3", "config.capnp"], {
      cwd: folder,
      stdio: ["ignore", "pipe", "inherit", "pipe"],
    });

    const killer = spawn("/bin/sh", ["-c", killAtTheEnd, "sh", `${child.pid}`], {
      stdio: ["pipe", "ignore", "ignore"],
    });

    const [output, control] = [child.stdout, child.stdio[3]].map((stream) =>
      parse(instance(Readable), stream),
    );

    if (output === undefined || control === undefined) {
      throw new Error("workerd has no output");
    }

    const { port } = parse(Listening, JSON.parse(await waitFor(control, /^\{.*"listen".*\}$/mu)));

    return { child, killer, output, port };
  }

  let server = await start();

  async function kill(): Promise<void> {
    if (server.child.exitCode === null && server.child.signalCode === null) {
      const over = once(server.child, "exit");

      server.killer.stdin.end();
      await over;
    }
  }

  return {
    folder,
    port: () => server.port,
    pid: () => server.child.pid,
    output: () => server.output,
    start: async () => {
      server = await start();
    },
    kill,
    stop: async () => {
      await kill();
      await rm(folder, { recursive: true, force: true });
    },
  };
}
