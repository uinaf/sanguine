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
