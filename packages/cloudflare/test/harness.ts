import { once } from "node:events";
import { join } from "node:path";

import {
  type ClientMessageKind,
  decodeServerMessage,
  encodeClientMessage,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { array, instance, object, parse, string } from "valibot";
import { build } from "vite";
import { expect, onTestFinished } from "vite-plus/test";

import { readBuilt } from "../../../tools/built.ts";
import { startWorkerd } from "../../../tools/workerd.ts";
import { knock, sees } from "../../server/test/harness.ts";
import type { Hosted } from "../../server/test/host-suite.ts";

const Built = array(object({ output: array(object({ code: string() })) }));

type Options = {
  readonly flags?: ReadonlyArray<string>;
  readonly memoryMb?: number;
};

const configFor = (
  port: number,
  { flags = [], memoryMb }: Options,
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
  compatibilityFlags = ${JSON.stringify(flags)},${
    memoryMb === undefined
      ? ""
      : `
  limits = (memoryMb = ${memoryMb}),`
  }
  bindings = [
    (name = "CANVAS", durableObjectNamespace = "Canvas"),
    (name = "CHECKER", durableObjectNamespace = "Checker"),
  ],
  durableObjectNamespaces = [
    (className = "Canvas", uniqueKey = "canvas", enableSql = true),
    (className = "Checker", uniqueKey = "checker", enableSql = true),
  ],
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

/** Our Worker in the server that Cloudflare publishes. It ends with the test. */
export async function startCloudflare(
  port: number,
  file = "worker.ts",
  options: Options = {},
): Promise<Hosted> {
  const worker = workers.get(file) ?? bundle(file);

  workers.set(file, worker);

  const server = await startWorkerd({
    ...{ "worker.js": await worker, "core.wasm": await readBuilt("core") },
    "config.capnp": configFor(port, options),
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

/** A page that has said hello. */
export async function comeToCanvas(port: number, canvas = "plan") {
  const origin = `http://localhost:${port}`;
  const socket = knock({ port, origin, path: `/sanguine/canvas/${canvas}` });
  const heard: Array<ServerMessageKind> = [];

  const say = (kind: ClientMessageKind) => {
    const message = encodeClientMessage({ oldestOpenEdit: 1, kind });

    socket.send(message.ok ? message.bytes : expect.fail("the schema refuses it"));
  };

  socket.binaryType = "arraybuffer";
  socket.on("message", (data) => {
    const message = decodeServerMessage(new Uint8Array(parse(instance(ArrayBuffer), data)));

    heard.push(message.ok ? message.value.kind : expect.fail("the page cannot read it"));
  });
  await once(socket, "open");

  const page = crypto.getRandomValues(new Uint8Array(16));

  say({
    case: "hello",
    value: { protocol: 6, clientId: "", historyId: "", position: 0, pass: "", page },
  });

  return { socket, say, heard, cases: () => heard.map((kind) => kind.case) };
}

/** A page that has said hello and heard the first answer. */
export async function openPage(port: number) {
  const page = await comeToCanvas(port);

  await sees(() => page.heard.length > 0, true);

  return page;
}
