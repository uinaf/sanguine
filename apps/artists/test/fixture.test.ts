import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";

import { array, parse, string } from "valibot";
import { expect, test } from "vite-plus/test";

import { endpoint } from "./provider.ts";
import { eye, feather, idle, Report, startServer, wholeDrawing, workers } from "./server.ts";

const run = promisify(execFile);

const start = async () => (await startServer()).get;

async function processResidentMiB(pid: number | undefined) {
  const { stdout } = await run("ps", ["-o", "rss=", "-p", `${pid}`]);

  return Number(stdout) / 1024;
}

const human = {
  author: "human",
  ink: JSON.stringify({ d: "M0 0L1 1", x: 0, y: 0, width: 2, color: "white" }),
};

test.each(["room", "artist"])("%s global fetch reaches the denial Worker", async (worker) => {
  const get = await start();
  const response = await get(`probe-${worker}`);
  expect(await response.text()).toBe(`outbound denied: http://127.0.0.1/${worker}`);
  expect(response.status).toBe(403);
});

test("only the four canvas tools reach the fixture and only valid paths reach SQLite", async () => {
  const { get, server } = await startServer();
  expect(await (await get("read")).json()).toEqual([]);
  const memory = [await processResidentMiB(server.pid())];
  const startTime = performance.now();
  expect(await (await get("ready")).json()).toEqual(idle);
  const startup = performance.now() - startTime;
  memory.push(await processResidentMiB(server.pid()));
  const report = parse(Report, await (await get("draw")).json());
  memory.push(await processResidentMiB(server.pid()));
  const { "artist.js": code } = await workers();
  process.stdout.write(
    `Artist: ${code.length} bytes (${gzipSync(code).length} gzip), first ready response ${startup.toFixed()} ms, ` +
      `resident memory of the whole workerd process ${memory.map((mib) => mib.toFixed()).join(", ")} MiB ` +
      `before the artist object, ready, after a drawing\n`,
  );
  expect(memory).toSatisfy((all: Array<number>) => all.every((mib) => mib > 0));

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
  expect(await (await get("traffic")).json()).toEqual(wholeDrawing);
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
