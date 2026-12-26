import { join } from "node:path";

import { array, object, parse, string } from "valibot";
import { build } from "vite";
import { onTestFinished } from "vite-plus/test";

import { readBuilt } from "../../../tools/built.ts";
import { startWorkerd } from "../../../tools/workerd.ts";
import type { Hosted } from "../../server/test/host-suite.ts";

const Built = array(object({ output: array(object({ code: string() })) }));

const configFor = (
  port: number,
  flags: ReadonlyArray<string>,
) => `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = .main), (name = "disk", disk = (path = "disk", writable = true))],
  sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "main")],
);
const main :Workerd.Worker = (
  modules = [
    (name = "worker.js", esModule = embed "worker.js"),
    (name = "core.wasm", wasm = embed "core.wasm"),
  ],
  compatibilityDate = "2026-12-01",
  compatibilityFlags = ${JSON.stringify(flags)},
  bindings = [(name = "CANVAS", durableObjectNamespace = "Canvas")],
  durableObjectNamespaces = [(className = "Canvas", uniqueKey = "canvas", enableSql = true)],
  durableObjectStorage = (localDisk = "disk"),
);
`;

async function bundle(file: string): Promise<string> {
  const built = await build({
    ...{ configFile: false, logLevel: "error", root: import.meta.dirname },
    ssr: { noExternal: true, target: "webworker" },
    build: {
      ...{ write: false, minify: false, ssr: join(import.meta.dirname, file) },
      rolldownOptions: {
        external: [/\.wasm$/u, /^node:/u],
        output: { paths: (id) => (id.endsWith(".wasm") ? "./core.wasm" : id) },
      },
    },
  });

  return parse(Built, [built].flat())[0]?.output[0]?.code ?? "";
}

const workers = new Map<string, Promise<string>>();

type Program = { readonly file?: string; readonly flags?: ReadonlyArray<string> };

/** Our Worker in the server that Cloudflare publishes. It ends with the test. */
export async function startCloudflare(
  port: number,
  { file = "worker.ts", flags = [] }: Program = {},
): Promise<Hosted> {
  const worker = workers.get(file) ?? bundle(file);

  workers.set(file, worker);

  const server = await startWorkerd({
    ...{ "worker.js": await worker, "core.wasm": await readBuilt("core") },
    "config.capnp": configFor(port, flags),
  });

  onTestFinished(server.stop);

  let said = "";

  const listen = () => {
    said = "";
    server.output().on("data", (chunk) => {
      said += String(chunk);
    });
  };

  listen();

  return {
    said: () => said,
    kill: server.kill,
    start: async () => {
      await server.start();
      listen();
    },
  };
}
