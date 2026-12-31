import { builtinModules } from "node:module";

import { build } from "esbuild";
import { array, boolean, number, object, parse, string, unknown } from "valibot";
import { onTestFinished } from "vite-plus/test";

import { startWorkerd } from "../../../tools/workerd.ts";

const config = `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
 services = [
   (name = "room",worker = .room),
   (name = "artist",worker = .artist),
   (name = "disk",disk = (path = "disk",writable = true)),
   (name = "deny",worker = (
     compatibilityDate = "2026-12-01",
     modules = [(name = "deny.js",esModule = "const seen=[];export default {fetch({url}){if(url==='http://denied.invalid/')return Response.json(seen);seen.push(url);return new Response('outbound denied: '+url,{status:403})}}")]))
 ],
 sockets = [(name = "http",address = "127.0.0.1:0",http = (),service = "room")]);
const room :Workerd.Worker = (
  globalOutbound = "deny",
  modules = [(name = "room.js",esModule = embed "room.js")],
  compatibilityDate = "2026-12-01",
  bindings = [
    (name = "ARTIST",durableObjectNamespace = (className = "Artist",serviceName = "artist")),
    (name = "ROOM",durableObjectNamespace = "Room")
  ],
  durableObjectNamespaces = [(className = "Room",uniqueKey = "room",enableSql = true)],durableObjectStorage = (localDisk = "disk"));
const artist :Workerd.Worker = (
  globalOutbound = "deny",
  modules = [(name = "artist.js",esModule = embed "artist.js")],
  compatibilityDate = "2026-12-01", limits = (memoryMb = 128),
  bindings = [
    (name = "ROOM",durableObjectNamespace = (className = "Room",serviceName = "room"))],
  durableObjectNamespaces = [(className = "Artist",uniqueKey = "artist",enableSql = true)],durableObjectStorage = (localDisk = "disk"));`;

async function bundle(entry: string) {
  const result = await build({
    absWorkingDir: import.meta.dirname,
    entryPoints: [entry],
    write: false,
    bundle: true,
    minify: true,
    format: "esm",
    conditions: ["workerd", "worker", "browser"],
    external: ["node:*", ...builtinModules],
    banner: { js: 'import {createRequire} from "node:module";const require=createRequire("/");' },
    plugins: [
      {
        name: "deny-install",
        setup(builder) {
          builder.onResolve({ filter: /^(@npmcli\/(arborist|config)|pacote)(\/|$)/ }, () => ({
            path: "denied",
            namespace: "install",
          }));
          builder.onLoad({ filter: /.*/, namespace: "install" }, () => ({
            contents: 'throw Error("Package installation disabled")',
          }));
        },
      },
    ],
  });

  const file = result.outputFiles[0];

  if (!file) {
    throw Error("No worker output");
  }

  return file.contents;
}

async function buildAll() {
  return { "artist.js": await bundle("artist.ts"), "room.js": await bundle("room.ts") };
}

let built: ReturnType<typeof buildAll> | undefined;

/** Both Workers, built once for each test file. */
export function workers() {
  built ??= buildAll();

  return built;
}

/** The artist, a stand-in for the room and the denial Worker in workerd, until the test ends. */
export async function startServer() {
  const server = await startWorkerd({ ...(await workers()), "config.capnp": config });
  onTestFinished(() => server.stop());

  const get = (path: string) =>
    fetch(`http://127.0.0.1:${server.port()}/${path}`, { signal: AbortSignal.timeout(15_000) });

  return { server, get };
}

export const feather = {
  author: "pip",
  ink: JSON.stringify({ d: "M2 4L6 8", x: 0, y: 0, width: 2, color: "red" }),
};

export const eye = {
  author: "pip",
  ink: JSON.stringify({
    d: "M0 -20C9.4 -20 20 -9.4 20 0C20 9.4 9.4 20 0 20C-9.4 20 -20 9.4 -20 0C-20 -9.4 -9.4 -20 0 -20",
    x: 0,
    y: 0,
    width: 2,
    color: "red",
  }),
};

export const Report = object({
  offers: array(array(string())),
  parameters: array(unknown()),
  results: array(string()),
  calls: array(string()),
  asked: array(string()),
  stalled: array(boolean()),
  blocked: number(),
  finished: boolean(),
});

export const idle = {
  offers: [],
  parameters: [],
  calls: [],
  asked: [],
  results: [],
  stalled: [],
  blocked: 0,
  finished: false,
};

/** The paths that the room hears until the artist saved its first stroke. */
export const untilFirstSave = [
  "/model",
  "/model",
  "/observe",
  "/model",
  "/inspect",
  "/model",
  "/model",
  "/draw",
];

export const wholeDrawing = [
  ...untilFirstSave,
  "/model",
  "/draw",
  "/model",
  "/model",
  "/model",
  "/finish",
];

export const probe = "http://127.0.0.1/artist";

/** What reached the denial Worker. The probe leaves last, so earlier requests stand before it. */
export async function outbound(get: (path: string) => Promise<Response>) {
  await get("probe-artist");

  return parse(array(string()), await (await get("denied")).json());
}
