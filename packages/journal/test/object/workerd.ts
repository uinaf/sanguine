import { join } from "node:path";

import { array, object, parse, string, unknown } from "valibot";
import { build } from "vite";

import { startWorkerd, waitFor } from "../../../../tools/workerd.ts";
import type { Step } from "../../../testing/src/steps.ts";
import { pack, unpack, type Value } from "./wire.ts";

const Built = array(object({ output: array(object({ code: string() })) }));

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

/** Durable Objects on this computer, in the server that Cloudflare publishes. */
export async function startObjects(): Promise<Objects> {
  const server = await startWorkerd({ "worker.js": await bundle(), "config.capnp": config });

  const send = (name: string, asked: Asked): Promise<Response> =>
    fetch(`http://127.0.0.1:${server.port()}/${name}`, { method: "POST", body: pack(asked) });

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
      const reached = waitFor(server.output(), new RegExp(`dies ${asked.dieAt}`, "u"));

      const answered = send(name, asked).then(
        (response) => response.text(),
        () => "nothing",
      );

      const first = await Promise.race([reached, answered]);

      await server.kill();
      await server.start();

      if (!first.startsWith("dies ")) {
        throw new Error(`the object was not killed ${asked.dieAt}, but said ${first}`);
      }
    },
    stop: server.stop,
  };
}
