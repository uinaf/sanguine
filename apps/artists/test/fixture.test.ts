import { builtinModules } from "node:module";
import { gzipSync } from "node:zlib";

import { build } from "esbuild";
import { array, boolean, number, object, parse, string, unknown } from "valibot";
import { beforeAll, expect, onTestFinished, test } from "vite-plus/test";

import { startWorkerd } from "../../../tools/workerd.ts";
import { endpoint } from "./provider.ts";

const config = `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
 services = [
   (name = "room",worker = .room),
   (name = "artist",worker = .artist),
   (name = "disk",disk = (path = "disk",writable = true)),
   (name = "deny",worker = (
     compatibilityDate = "2026-12-01",
     modules = [(name = "deny.js",esModule = "export default {fetch(request){return new Response('outbound denied: '+request.url,{status:403})}}")]))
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

const files: Record<string, string | Uint8Array> = {};

beforeAll(async () => {
  files["artist.js"] = await bundle("artist.ts");
  files["room.js"] = await bundle("room.ts");
});

async function start() {
  const server = await startWorkerd({ ...files, "config.capnp": config });
  onTestFinished(() => server.stop());

  return (path: string) =>
    fetch(`http://127.0.0.1:${server.port()}/${path}`, { signal: AbortSignal.timeout(15_000) });
}

const feather = {
  author: "pip",
  ink: JSON.stringify({ d: "M2 4L6 8", x: 0, y: 0, width: 2, color: "red" }),
};

const eye = {
  author: "pip",
  ink: JSON.stringify({
    d: "M0 -20C9.4 -20 20 -9.4 20 0C20 9.4 9.4 20 0 20C-9.4 20 -20 9.4 -20 0C-20 -9.4 -9.4 -20 0 -20",
    x: 0,
    y: 0,
    width: 2,
    color: "red",
  }),
};

const human = {
  author: "human",
  ink: JSON.stringify({ d: "M0 0L1 1", x: 0, y: 0, width: 2, color: "white" }),
};

const Report = object({
  offers: array(array(string())),
  parameters: array(unknown()),
  results: array(string()),
  calls: array(string()),
  stalled: array(boolean()),
  blocked: number(),
  finished: boolean(),
});

const idle = {
  offers: [],
  parameters: [],
  calls: [],
  results: [],
  stalled: [],
  blocked: 0,
  finished: false,
};

test.each(["room", "artist"])("%s global fetch reaches the denial Worker", async (worker) => {
  const get = await start();
  const response = await get(`probe-${worker}`);
  expect(await response.text()).toBe(`outbound denied: http://127.0.0.1/${worker}`);
  expect(response.status).toBe(403);
});

test("only the four canvas tools reach the fixture and only valid paths reach SQLite", async () => {
  const get = await start();
  const startTime = performance.now();
  expect(await (await get("ready")).json()).toEqual(idle);
  const startup = performance.now() - startTime;
  const report = parse(Report, await (await get("draw")).json());
  const code = files["artist.js"] ?? "";
  process.stdout.write(
    `Artist: ${code.length} bytes (${gzipSync(code).length} gzip), first ready response ${startup.toFixed()} ms\n`,
  );

  expect(report.offers).toEqual(
    Array.from({ length: 9 }, () => ["draw", "finish", "inspect", "observe"]),
  );
  const coordinate = { type: "integer", minimum: -64, maximum: 64 };
  const points = { type: "array", items: coordinate, minItems: 4, maxItems: 48 };
  expect(report.parameters).toMatchObject(
    Array.from({ length: 9 }, () => ({
      draw: { properties: { points } },
      inspect: { properties: { x: coordinate, y: coordinate } },
    })),
  );
  expect(report.calls).toEqual(["observe", "inspect", "draw", "draw", "draw", "finish"]);
  expect(report.blocked).toBe(1);
  expect(report.finished).toBe(true);
  expect(report.results).toEqual([
    expect.stringContaining(String.raw`No tool named \"execute\"`),
    "empty",
    "clear",
    expect.stringContaining("points"),
    "committed",
    "committed",
    expect.stringContaining("invalid path"),
    expect.stringContaining("points"),
  ]);
  expect(await (await get("read")).json()).toEqual([feather, eye]);
});

test("a repeated tool operation stores its stroke once and refuses a changed payload", async () => {
  const get = await start();
  const response = await get("repeat");
  expect(response.status).toBe(200);
  expect(parse(Report, await response.json()).finished).toBe(true);
  expect(await (await get("read")).json()).toEqual([feather, eye]);
  const traffic = parse(array(string()), await (await get("traffic")).json());
  expect(traffic.filter((path) => path === "/draw")).toHaveLength(6);
});

test("a lost tool reply leaves the room usable and the replay blocked", async () => {
  const get = await start();
  expect(await (await get("interrupt")).text()).toContain("lost tool reply");
  expect(await (await get("human")).text()).toBe("saved");
  const traffic = await (await get("traffic")).json();
  const ink = await (await get("read")).json();
  expect(traffic).toEqual([
    "/model",
    "/model",
    "/observe",
    "/model",
    "/inspect",
    "/model",
    "/model",
    "/draw",
  ]);
  expect(ink).toEqual([feather, human]);

  expect(await (await get("replay")).json()).toEqual({
    ...idle,
    blocked: 1,
    replay: {
      status: 403,
      tool: {
        role: "tool",
        tool_call_id: "call4",
        content: expect.stringContaining("Tool execution interrupted: draw"),
      },
    },
  });
  expect((await get("draw")).status).toBe(403);
  expect(await (await get("traffic")).json()).toEqual(traffic);
  expect(await (await get("read")).json()).toEqual(ink);
});

test.each([
  ["revoke", ["/inspect"]],
  ["withdraw", []],
])(
  "%s during a tool call ends the session before another model or tool call",
  async (trial, last) => {
    const get = await start();
    const report = parse(Report, await (await get(trial)).json());
    expect(report.finished).toBe(false);
    expect(report.calls).toEqual(["observe", "inspect"]);
    expect(report.offers).toHaveLength(3);
    const traffic = ["/model", "/model", "/observe", "/model", ...last];
    expect(await (await get("traffic")).json()).toEqual(traffic);
    expect(await (await get("read")).json()).toEqual([]);
  },
);

test("expiry ends a run whose provider never answers, and the same host can draw again", async () => {
  const get = await start();
  expect(await (await get("ready")).json()).toEqual(idle);
  let ended = false;

  const stalled = get("stall").finally(() => {
    ended = true;
  });

  stalled.catch(() => {});

  expect(await (await get("reached")).json()).toEqual([{ url: endpoint, method: "POST" }]);
  expect(await (await get("human")).text()).toBe("saved");
  expect(ended).toBe(false);

  expect(await (await stalled).json()).toEqual({ ...idle, stalled: [true] });
  expect(await (await get("traffic")).json()).toEqual(["/model"]);
  expect(await (await get("read")).json()).toEqual([human]);

  const next = parse(Report, await (await get("draw")).json());
  expect(next.finished).toBe(true);
  expect(next.stalled).toEqual([true]);
  expect(next.calls).toEqual(["observe", "inspect", "draw", "draw", "draw", "finish"]);
  expect(await (await get("read")).json()).toEqual([human, feather, eye]);
});

test("interruption before the prompt cannot authorize a recovered host", async () => {
  const get = await start();
  const interrupted = await get("startup");
  expect(await interrupted.text()).toContain("interrupted before prompt");
  expect(await (await get("recover")).json()).toEqual(idle);
  expect((await get("startup")).status).toBe(403);
  expect(await (await get("traffic")).json()).toEqual([]);
  expect(await (await get("read")).json()).toEqual([]);
});

test.each(["expired", "cancel"])(
  "%s prevents the first prompt from reaching the provider",
  async (trial) => {
    const get = await start();
    expect(await (await get(trial)).json()).toEqual(idle);
    expect(await (await get("traffic")).json()).toEqual([]);
    expect(await (await get("read")).json()).toEqual([]);
  },
);

test("the room accepts ink after the artist exhausts its own memory", async () => {
  const get = await start();
  expect(await (await get("ready")).json()).toEqual(idle);
  const pressure = await get("pressure");
  expect(await pressure.text()).toContain("memory");
  expect(await (await get("human")).text()).toBe("saved");
  expect(await (await get("read")).json()).toEqual([human]);
});
