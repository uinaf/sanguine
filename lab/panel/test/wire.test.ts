import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";
import { WebSocket } from "ws";

import { thisCheckout } from "../../../tools/checkout.ts";
import { reservePort } from "../../bench/port.ts";
import { commands } from "../src/commands.ts";
import { openPanel } from "../src/panel.ts";

test("a text message reaches the server, which hangs up and goes on", { timeout: 30_000 }, async () => {
  const storage = await mkdtemp(join(tmpdir(), "sanguine-panel-"));
  const { port, free } = await reservePort();
  const panel = await openPanel({ checkout: thisCheckout().id, port, storage, commands });

  const open = async (): Promise<WebSocket> => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/canvas`, { origin: panel.address });

    await once(socket, "open");

    return socket;
  };

  try {
    const [first, second] = [await open(), await open()];

    first.send("hello");
    await once(first, "close");
    expect(second.readyState).toBe(WebSocket.OPEN);
    expect(await panel.sight()).toMatchObject({ server: "up", connections: 1 });
    second.close();
  } finally {
    await panel.close();
    await rm(storage, { recursive: true, force: true });
    free();
  }
});
