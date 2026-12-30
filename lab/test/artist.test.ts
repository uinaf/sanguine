import { parse } from "valibot";
import { expect, test } from "vite-plus/test";

import {
  eye,
  feather,
  idle,
  outbound,
  probe,
  Report,
  startServer,
  untilFirstSave,
  wholeDrawing,
} from "../../apps/artists/test/server.ts";

const lines = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    author: "pip",
    ink: JSON.stringify({ d: `M0 ${i}L10 ${i}`, x: 0, y: 0, width: 2, color: "white" }),
  }));

const times = (count: number, ...paths: Array<string>) =>
  Array.from({ length: count }, () => paths).flat();

test("a complete drawing sends nothing through the global fetch", async () => {
  const { get } = await startServer();
  const response = await get("draw");
  expect(response.status).toBe(200);
  expect(parse(Report, await response.json()).finished).toBe(true);
  expect(await outbound(get)).toEqual([probe]);
});

test("a server killed during a save comes back closed, and only a new grant draws", async () => {
  const { get, server } = await startServer();
  const drawing = expect(get("hold")).rejects.toThrow("fetch failed");
  expect(await (await get("held")).text()).toBe("held");
  await server.kill();
  await drawing;
  await server.start();

  expect(await (await get("replay")).json()).toMatchObject({
    ...idle,
    blocked: 1,
    replay: {
      status: 403,
      tool: { content: expect.stringContaining("Tool execution interrupted: draw") },
    },
  });
  expect((await get("draw")).status).toBe(403);
  expect(await (await get("traffic")).json()).toEqual(untilFirstSave);
  expect(await (await get("read")).json()).toEqual([feather]);

  expect(await (await get("end-grant")).text()).toBe("ended");
  const response = await get("draw");
  expect(response.status).toBe(200);
  expect(parse(Report, await response.json())).toMatchObject({
    calls: ["observe", "inspect", "draw", "draw", "draw", "finish"],
    finished: true,
  });
  expect(await (await get("traffic")).json()).toEqual([...untilFirstSave, ...wholeDrawing]);
  expect(await (await get("read")).json()).toEqual([feather, feather, eye]);
  expect(await outbound(get)).toEqual([probe]);
});

test("an artist finishes after nine strokes, on its last step with tools", async () => {
  const { get } = await startServer();
  const report = parse(Report, await (await get("nine")).json());
  expect(report.finished).toBe(true);
  expect(report.asked).toEqual(["observe", ...times(9, "draw"), "finish"]);
  expect(report.calls).toEqual(report.asked);
  expect(await (await get("traffic")).json()).toEqual([
    ...["/model", "/observe"],
    ...times(9, "/model", "/draw"),
    ...["/model", "/finish"],
  ]);
  expect(await (await get("read")).json()).toEqual(lines(9));
});

test("a finish one step later never reaches the room, and the ten strokes stay", async () => {
  const { get } = await startServer();
  const report = parse(Report, await (await get("ten")).json());
  expect(report.finished).toBe(false);
  expect(report.asked).toEqual(["observe", ...times(10, "draw"), "finish"]);
  expect(report.calls).toEqual(["observe", ...times(10, "draw")]);
  expect(await (await get("traffic")).json()).toEqual([
    ...["/model", "/observe"],
    ...times(10, "/model", "/draw"),
    "/model",
  ]);
  expect(await (await get("read")).json()).toEqual(lines(10));
});

test("a closed stroke straight back to its start is saved as one straight line", async () => {
  const { get } = await startServer();
  expect(parse(Report, await (await get("back")).json()).finished).toBe(true);
  expect(await (await get("read")).json()).toEqual([
    {
      author: "pip",
      ink: JSON.stringify({ d: "M0 0L0 30", x: 0, y: 0, width: 2, color: "white" }),
    },
  ]);
});
