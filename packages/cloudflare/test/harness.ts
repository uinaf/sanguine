import { once } from "node:events";
import { resolve } from "node:path";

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
import { startWorkerd, type Workerd } from "../../../tools/workerd.ts";
import { knock, sees } from "../../server/test/harness.ts";
import type { Hosted } from "../../server/test/host-suite.ts";

const Built = array(object({ output: array(object({ code: string() })) }));

/** One file of a page: its type and its content. */
export type PageFile = { readonly type: string; readonly body: Uint8Array };

type Options = {
  readonly operator?: {
    file: string;
    origin: string;
    secrets: Readonly<Record<string, string>>;
  };
  readonly outbound?: ReadonlyMap<string, string>;
  readonly checkerWorker?: string;
  readonly flags?: ReadonlyArray<string>;
  readonly memoryMb?: number;
  readonly secrets?: Readonly<Record<string, string>>;
  readonly processEnv?: Readonly<Record<string, string>>;
  readonly page?: ReadonlyMap<string, PageFile>;
};

const configFor = (
  port: number,
  { flags = [], memoryMb, secrets = {}, page, checkerWorker, outbound, operator }: Options,
) => `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [
    ${outbound ? '(name = "outbound", worker = (compatibilityDate = "2026-12-01", modules = [(name = "outbound.js", esModule = embed "outbound.js")])),' : ""}
    (name = "main", worker = .main),${page === undefined ? "" : '\n    (name = "front", worker = .front),'}
    ${checkerWorker ? '(name = "checks", worker = .checks),' : ""}
    ${operator ? '(name = "operator", worker = .operator),' : ""}
    (name = "disk", disk = (path = "disk", writable = true)),
  ],
  sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "${page === undefined ? "main" : "front"}")],
);
const main :Workerd.Worker = (
  ${outbound ? 'globalOutbound = "outbound",' : ""}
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
    (name = "CHECKER", durableObjectNamespace = ${checkerWorker ? '(className = "Checker", serviceName = "checks")' : '"Checker"'}),${Object.entries(
      secrets,
    )
      .map(([name, text]) => `\n    (name = "${name}", text = ${JSON.stringify(text)}),`)
      .join("")}
  ],
  durableObjectNamespaces = [
    (className = "Canvas", uniqueKey = "canvas", enableSql = true),
    ${checkerWorker ? "" : '(className = "Checker", uniqueKey = "checker", enableSql = true),'}
  ],
  durableObjectStorage = (localDisk = "disk"),
);
${
  checkerWorker
    ? `const checks :Workerd.Worker = (
  modules = [
    (name = "checker.js", esModule = embed "checker.js"),
    (name = "core.wasm", wasm = embed "core.wasm"),
  ],
  compatibilityDate = "2026-12-01",
  ${memoryMb === undefined ? "" : `limits = (memoryMb = ${memoryMb}),`}
  durableObjectNamespaces = [(className = "Checker", uniqueKey = "checker", enableSql = true)],
  durableObjectStorage = (localDisk = "disk"),
);`
    : ""
}
${
  page === undefined
    ? ""
    : `const front :Workerd.Worker = (
  modules = [(name = "front.js", esModule = embed "front.js")],
  compatibilityDate = "2026-12-01",
  bindings = [(name = "MAIN", service = "main")${operator ? ', (name = "OPERATOR", service = "operator")' : ""}],
);
`
}
${
  operator
    ? `const operator :Workerd.Worker = (
  ${outbound ? 'globalOutbound = "outbound",' : ""}
  compatibilityDate = "2026-12-01",
  modules = [(name = "operator.js", esModule = embed "operator.js")],
  bindings = [
    (name = "CANVAS", durableObjectNamespace = (className = "Canvas", serviceName = "main")),
    ${Object.entries(operator.secrets)
      .map(([name, text]) => `(name = "${name}", text = ${JSON.stringify(text)}),`)
      .join("\n")}
  ],
);`
    : ""
}`;

const frontFor = (page: ReadonlyMap<string, PageFile>, operator?: Options["operator"]): string => {
  const files = [...page].map(([path, { type, body }]) => [
    path,
    { type, body: Buffer.from(body).toString("base64") },
  ]);

  return `const files = new Map(${JSON.stringify(files)});

export default {
  fetch: (request, { MAIN, OPERATOR }) => {
    const {pathname}=new URL(request.url);
    ${
      operator
        ? `if(pathname === "/operator" || pathname.startsWith("/operator/") || pathname.startsWith("/test/")){
      const origin = ${JSON.stringify(operator.origin)};
      const forwarded = new Request(origin + pathname, request);
      if (request.headers.get("Origin") === new URL(request.url).origin) {
        forwarded.headers.set("Origin", origin);
      }
      return OPERATOR.fetch(forwarded);
    }`
        : ""
    }
    const file = files.get(pathname);

    return file === undefined
      ? MAIN.fetch(request)
      : new Response(Uint8Array.fromBase64(file.body), { headers: { "content-type": file.type } });
  },
};
`;
};

async function bundle(file: string, processEnv: Options["processEnv"]): Promise<string> {
  const built = await build({
    ...{ configFile: false, logLevel: "error", root: import.meta.dirname },
    ...(processEnv && { define: { "process.env": JSON.stringify(processEnv) } }),
    ssr: { noExternal: true, target: "webworker" },
    build: {
      ...{ write: false, minify: false, ssr: file },
      rolldownOptions: {
        external: [/\.wasm$/u, /^(?:node|cloudflare):/u],
        output: { paths: (id) => (id.endsWith(".wasm") ? "./core.wasm" : id) },
      },
    },
  });

  return parse(Built, [built].flat())[0]?.output[0]?.code ?? "";
}

const workers = new Map<string, Promise<string>>();

/** Our Worker in the server that Cloudflare publishes, until `stop`. A path counts from this folder. */
export async function openCloudflare(
  port: number,
  file = "worker.ts",
  options: Options = {},
): Promise<Hosted & Pick<Workerd, "folder" | "stop">> {
  const path = resolve(import.meta.dirname, file);
  const key = JSON.stringify([path, options.processEnv]);
  const worker = workers.get(key) ?? bundle(path, options.processEnv);

  workers.set(key, worker);

  const server = await startWorkerd({
    ...(options.outbound && {
      "outbound.js": `const replies = new Map(${JSON.stringify([...options.outbound])});
        export default { fetch(request) {
          return request.method === "GET" && replies.has(request.url)
            ? new Response(replies.get(request.url), {headers: {"Content-Type":"application/json"}})
            : new Response(null, {status:403});
        }};`,
    }),
    ...{ "worker.js": await worker, "core.wasm": await readBuilt("core") },
    ...(options.checkerWorker && {
      "checker.js": await bundle(
        resolve(import.meta.dirname, options.checkerWorker),
        options.processEnv,
      ),
    }),
    ...(options.operator && {
      "operator.js": await bundle(
        resolve(import.meta.dirname, options.operator.file),
        options.processEnv,
      ),
    }),
    ...(options.page && { "front.js": frontFor(options.page, options.operator) }),
    "config.capnp": configFor(port, options),
  });

  let said = "";

  const listen = () => {
    said = "";
    server.output().on("data", (chunk) => {
      said += String(chunk);
    });
  };

  listen();

  return {
    ...{ folder: server.folder, stop: server.stop },
    said: () => said,
    kill: server.kill,
    start: async () => {
      await server.start();
      listen();
    },
  };
}

/** The same, and it ends with the test. */
export async function startCloudflare(
  port: number,
  file?: string,
  options?: Options,
): Promise<Hosted & Pick<Workerd, "folder">> {
  const server = await openCloudflare(port, file, options);

  onTestFinished(server.stop);

  return server;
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
