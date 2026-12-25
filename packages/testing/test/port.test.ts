import { randomInt } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";

import { expect, onTestFinished, test } from "vite-plus/test";

import { reservePort } from "../src/port.ts";

test("a server keeps the ports of all its people while it is down", async () => {
  const first = 28_000 + 16 * randomInt(200);
  const second = first + 4;
  const ports = { first, last: first + 7, each: 4 };
  const one = await reservePort(ports, () => first);

  onTestFinished(one.free);
  expect(one.port).toBe(first);

  const picks = [first, second];
  const two = await reservePort(ports, () => picks.shift() ?? second);

  expect(two.port).toBe(second);
  two.free();

  const last = createServer().listen(second + 3, "127.0.0.1");

  onTestFinished(() => void last.close());
  await once(last, "listening");
  await expect(reservePort(ports, () => second)).rejects.toThrow("no free port");
});
