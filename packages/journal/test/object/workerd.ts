import { type ChildProcess, type ChildProcessByStdio, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, type Writable } from "node:stream";

import { array, instance, literal, number, object, parse, string, unknown } from "valibot";
import { build } from "vite";

import { thisCheckout } from "../../../../tools/checkout.ts";
import { installedTool, tools } from "../../../../tools/toolchain.ts";
import type { Step } from "../../../testing/src/steps.ts";
import { patience } from "../budget.ts";
import { pack, unpack, type Value } from "./wire.ts";

const Built = array(object({ output: array(object({ code: string() })) }));
const Listening = object({ event: literal("listen"), socket: string(), port: number() });

const config = `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = .main), (name = "disk", disk = (path = "disk", writable = true))],
  sockets = [(name = "http", address = "127.0.0.1:0", http = (), service = "main")],
);
const main :Workerd.Worker = (
  modules = [(name = "worker.js", esModule = embed "worker.js")],
  compatibilityDate = "2026-12-01",
  bindings = [(name = "STORE", durableObjectNamespace = "Store")],
  durableObjectNamespaces = [(className = "Store", uniqueKey = "store", enableSql = true)],
  durableObjectStorage = (localDisk = "disk"),
);
`;

const killAtTheEnd = 'read -r _; kill -KILL "$1"';

type Server = {
  child: ChildProcess;
  killer: ChildProcessByStdio<Writable, null, null>;
  output: Readable;
  port: number;
};

type Asked = {
  target: "journal" | "clients" | "sql";
  call: string;
  rounds: ReadonlyArray<ReadonlyArray<Value>>;
  dieAt?: Step;
};

export type Objects = {
  /** Makes each call in the object with this name, and gives the answers. */
  ask: (name: string, asked: Asked) => Promise<ReadonlyArray<unknown>>;
  /** Kills the process at this step of the call, and starts it again on the same files. */
  dies: (name: string, asked: Asked & { dieAt: Step }) => Promise<void>;
  stop: () => Promise<void>;
};

async function bundle(): Promise<string> {
  const built = await build({
    ...{ configFile: false, logLevel: "error", root: import.meta.dirname },
    ssr: { noExternal: true, target: "webworker" },
    build: { write: false, minify: false, ssr: join(import.meta.dirname, "worker.ts") },
  });

  return parse(Built, [built].flat())[0]?.output[0]?.code ?? "";
}

async function waitFor(from: Readable, pattern: RegExp): Promise<string> {
  let heard = "";

  for (;;) {
    const found = pattern.exec(heard)?.[0];

    if (found !== undefined) {
      return found;
    }

    const chunks = await once(from, "data", { signal: AbortSignal.timeout(patience.startMs) });

    heard += chunks.join("");
  }
}

/** Durable Objects on this computer, in the server that Cloudflare publishes. */
export async function startObjects(): Promise<Objects> {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-objects-"));
  const { root } = thisCheckout();
  const program = join(installedTool(root, tools.workerd), "bin/workerd");

  await mkdir(join(folder, "disk"));
  await writeFile(join(folder, "worker.js"), await bundle());
  await writeFile(join(folder, "config.capnp"), config);

  async function start(): Promise<Server> {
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
    const over = once(server.child, "exit");

    server.killer.stdin.end();
    await over;
  }

  const send = (name: string, asked: Asked): Promise<Response> =>
    fetch(`http://127.0.0.1:${server.port}/${name}`, { method: "POST", body: pack(asked) });

  return {
    ask: async (name, asked) => {
      const response = await send(name, asked);
      const said = await response.text();

      if (!response.ok) {
        throw new Error(said);
      }

      return parse(array(unknown()), unpack(said));
    },
    dies: async (name, asked) => {
      const reached = waitFor(server.output, new RegExp(`dies ${asked.dieAt}`, "u"));

      const answered = send(name, asked).then(
        (response) => response.text(),
        () => "nothing",
      );

      const first = await Promise.race([reached, answered]);

      await kill();
      server = await start();

      if (!first.startsWith("dies ")) {
        throw new Error(`the object was not killed ${asked.dieAt}, but said ${first}`);
      }
    },
    stop: async () => {
      await kill();
      await rm(folder, { recursive: true, force: true });
    },
  };
}
