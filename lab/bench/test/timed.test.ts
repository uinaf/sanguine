import { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";

import { instance, is } from "valibot";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { WebSocket } from "ws";

import { play } from "../play.ts";
import { workloads } from "../workloads.ts";
import type { How } from "../world.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

async function asksIn(how: How) {
  const workload = workloads.find(({ name }) => name === "restart");

  if (workload === undefined) {
    throw new Error("there is no workload to play");
  }

  const [heard, ping] = [
    vi.spyOn(EventEmitter.prototype, "emit"),
    vi.spyOn(WebSocket.prototype, "ping"),
  ];

  const asked = () =>
    ping.mock.calls.length +
    heard.mock.calls.filter(
      ([name], at) => name === "message" && is(instance(ChildProcess), heard.mock.contexts[at]),
    ).length;

  const played = await play(workload, how, async (_watched, run, rest) => {
    const before = asked();

    await run();

    const between = asked();

    await rest();

    return { run: between - before, rest: asked() - between };
  });

  if (played.tag === "wrong") {
    throw new Error(`${played.where}: ${played.difference.got}`);
  }

  return played.readings.get("move one object");
}

test("the bench asks nobody while a timed step runs", { timeout: 60_000 }, async () => {
  const [timed, counted] = [await asksIn("timed"), await asksIn("counted")];

  expect(timed?.run).toBe(0);
  expect(timed?.rest, "after the step").toBeGreaterThan(0);
  expect(counted?.run, "a counted step").toBeGreaterThan(0);
});
