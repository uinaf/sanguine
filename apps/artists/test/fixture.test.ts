import { builtinModules } from "node:module";
import { gzipSync } from "node:zlib";

import { build } from "esbuild";
import { array, boolean, number, object, parse, string, unknown } from "valibot";
import { beforeAll, expect, onTestFinished, test } from "vite-plus/test";

import { startWorkerd } from "../../../tools/workerd.ts";
import { openTrial } from "./trial.ts";

const config = (local?: {
  port: number;
  trial: string;
}) => `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
 services = [
   (name = "room",worker = .room),
   (name = "artist",worker = .artist),
   ${local ? `(name = "local", external = (address = "127.0.0.1:${local.port}", http = ())),` : ""}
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
    ${local ? `(name = "LOCAL", service = "local"), (name = "TRIAL", text = ${JSON.stringify(local.trial)}),` : ""}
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

async function start(local?: { port: number; trial: string }) {
  const server = await startWorkerd({ ...files, "config.capnp": config(local) });
  onTestFinished(() => server.stop());

  return (path: string) =>
    fetch(`http://127.0.0.1:${server.port()}/${path}`, { signal: AbortSignal.timeout(15_000) });
}

const feather = {
  author: "pip",
  ink: JSON.stringify({ d: "M2 4L6 8", x: 0, y: 0, width: 2, color: "red" }),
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
  blocked: number(),
  finished: boolean(),
});

const idle = { offers: [], parameters: [], calls: [], results: [], blocked: 0, finished: false };

test("OpenCode waits for Sanguine saves and undo leaves a changed feather", async () => {
  const room = await openTrial();
  const get = await start(room);
  const report = parse(Report, await (await get("draw")).json());
  expect(room.failures).toEqual([]);
  expect(report.finished).toBe(true);
  expect(report.results).toEqual(["empty", "committed", "committed"]);
  await room.waitForLines();
  expect(
    room
      .marks()
      .map((mark) => mark.ink)
      .sort(),
  ).toEqual(
    [feather.ink, JSON.stringify({ d: "M6 8L9 6", x: 0, y: 0, width: 2, color: "white" })].sort(),
  );
  await room.moveAndUndo();
  expect(room.marks().map((mark) => mark.ink)).toEqual([
    JSON.stringify({ d: "M2 4L6 8", x: 10, y: 0, width: 2, color: "red" }),
  ]);
});

test.each(["room", "artist"])("%s global fetch reaches the denial Worker", async (worker) => {
  const get = await start();
  const response = await get(`probe-${worker}`);
  expect(await response.text()).toBe(`outbound denied: http://127.0.0.1/${worker}`);
  expect(response.status).toBe(403);
});

test("only the four canvas tools reach the fixture and only a valid path reaches SQLite", async () => {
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
    Array.from({ length: 8 }, () => ["draw", "finish", "inspect", "observe"]),
  );
  const coordinate = { type: "integer", minimum: -64, maximum: 64 };
  const points = { type: "array", items: coordinate, minItems: 4, maxItems: 4 };
  expect(report.parameters).toMatchObject(
    Array.from({ length: 8 }, () => ({
      draw: { properties: { points } },
      inspect: { properties: { x: coordinate, y: coordinate } },
    })),
  );
  expect(report.calls).toEqual(["observe", "inspect", "draw", "draw", "finish"]);
  expect(report.blocked).toBe(1);
  expect(report.finished).toBe(true);
  expect(report.results).toEqual([
    expect.stringContaining(String.raw`No tool named \"execute\"`),
    "empty",
    "clear",
    expect.stringContaining("points"),
    "committed",
    "invalid path",
    expect.stringContaining("points"),
  ]);
  expect(await (await get("read")).json()).toEqual([feather]);
});

test("one tool operation stores one stroke and refuses a changed payload", async () => {
  const get = await start();
  const response = await get("repeat");
  expect(response.status).toBe(200);
  expect(parse(Report, await response.json()).finished).toBe(true);
  expect(await (await get("read")).json()).toEqual([feather]);
  const traffic = parse(array(string()), await (await get("traffic")).json());
  expect(traffic.filter((path) => path === "/draw")).toHaveLength(3);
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
