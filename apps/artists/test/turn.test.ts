import { setImmediate as nextTurn } from "node:timers/promises";
import { expect, test, vi } from "vite-plus/test";

import { openTurn, tools, type Room, type Transport } from "../src/turn.ts";
import { endpoint } from "./provider.ts";

function completion(session = "active", url = endpoint, method = "POST") {
  return new Request(url, { method, headers: { "x-opencode-session-id": session } });
}

function start(options: { room?: Room; send?: Transport; expiresAt?: number } = {}) {
  const cancel = new AbortController();

  const context = {
    sessionID: "active",
    messageID: "step1",
    id: "stroke1",
    signal: new AbortController().signal,
  };

  const calls: Array<Parameters<Room>[0]> = [];
  const sent: Array<Request> = [];

  const turn = openTurn(
    {
      sessionID: context.sessionID,
      signal: cancel.signal,
      grant: "drawing",
      expiresAt: options.expiresAt ?? Date.now() + 10_000,
    },
    async (call) => {
      calls.push(call);

      if (options.room) {
        return options.room(call);
      }

      return call.name === "model" ? "allowed" : call.name === "finish" ? "finished" : "committed";
    },
    endpoint,
    async (request) => {
      sent.push(request);

      return options.send ? options.send(request) : new Response("answer");
    },
  );

  return { cancel, context, calls, sent, turn };
}

const line = { points: [-64, 1, 64, -2], color: "red" };

test("neither the next model request nor another tool can overtake a save", async () => {
  const save = Promise.withResolvers<string>();

  const { turn, context, calls, sent } = start({
    room: async (call) => (call.name === "draw" ? save.promise : "allowed"),
  });

  const pending = turn.execute("draw", line, context);
  const next = turn.completion(completion());
  const finish = turn.execute("finish", {}, { ...context, id: "finish" });
  expect(calls.map((call) => call.name)).toEqual(["draw"]);
  expect(await next).toBeUndefined();
  expect(await finish).toBe("busy");
  expect(sent).toHaveLength(0);
  save.resolve("committed");
  expect(await pending).toBe("committed");
  expect(await (await turn.completion(completion()))?.text()).toBe("answer");
});

test("a held save keeps the draw tool pending until the room answers", async () => {
  const save = Promise.withResolvers<string>();
  const { turn, context, calls } = start({ room: () => save.promise });
  const answers: Array<string> = [];
  const pending = turn.execute("draw", line, context).then((answer) => answers.push(answer));
  expect(calls.map((call) => call.name)).toEqual(["draw"]);
  await nextTurn();
  expect(answers).toEqual([]);
  save.resolve("denied");
  await pending;
  expect(answers).toEqual(["disabled"]);
  expect(await turn.execute("finish", {}, context)).toBe("disabled");
  expect(calls).toHaveLength(1);
});

test("a repeated tool call keeps its identity even when its arguments change", async () => {
  const { turn, calls, context } = start();
  await turn.execute("draw", line, context);
  await turn.execute("draw", { ...line, color: "white" }, context);
  await turn.execute("draw", line, { ...context, messageID: "step2" });
  expect(calls).toMatchObject([
    { messageID: "step1", callID: "stroke1" },
    { messageID: "step1", callID: "stroke1" },
    { messageID: "step2", callID: "stroke1" },
  ]);
});

test("only the four tools are offered, with bounded website ink at the room boundary", async () => {
  const { turn, calls, context } = start();
  expect(Object.keys(tools).sort()).toEqual(["draw", "finish", "inspect", "observe"]);
  expect(await turn.execute("execute", {}, context)).toBe("disabled");
  expect(await turn.execute("model", {}, context)).toBe("disabled");
  expect(await turn.execute("inspect", { x: 65, y: 4 }, context)).toBe("invalid input");
  expect(await turn.execute("observe", { grant: "another" }, context)).toBe("invalid input");
  expect(await turn.execute("observe", { plan: "x".repeat(601) }, context)).toBe("invalid input");

  for (const input of [
    { ...line, points: [1, 2, 3] },
    { ...line, points: [0, 0, 0, 0] },
    { ...line, points: [-65, 0, 1, 2] },
    { ...line, color: "blue" },
    { ...line, d: "M0 0L1 2" },
    { ...line, points: [0, 0, 1, 1, 2] },
    { ...line, points: [0, 0, 5, 5, 5, 5] },
    { ...line, points: [0, 0, 1.5, 2] },
    { ...line, points: Array.from({ length: 50 }, (_, i) => i) },
    { ...line, part: "x".repeat(61) },
    { ...line, ends: "round" },
  ]) {
    expect(await turn.execute("draw", input, context)).toContain("invalid path");
  }

  expect(calls).toHaveLength(0);
  expect(await turn.execute("draw", line, context)).toBe("committed");
  expect(calls).toMatchObject([
    {
      grant: "drawing",
      sessionID: "active",
      name: "draw",
      ink: { d: "M-64 1L64 -2", x: 0, y: 0, width: 2, color: "red" },
    },
  ]);
});

test("only a matching completion reaches the provider; finish closes both paths", async () => {
  const { turn, calls, sent, context } = start();
  expect(await turn.execute("draw", line, { ...context, sessionID: "old" })).toBe("disabled");
  expect(await turn.execute("draw", line, { ...context, signal: AbortSignal.abort() })).toBe(
    "disabled",
  );

  for (const request of [
    completion("old"),
    completion("active", `${endpoint}?other`),
    completion("active", endpoint, "GET"),
    new Request(endpoint, { method: "POST" }),
  ]) {
    expect(await turn.completion(request)).toBeUndefined();
  }

  expect(calls).toHaveLength(0);
  expect(await (await turn.completion(completion()))?.text()).toBe("answer");
  expect(await turn.execute("finish", {}, context)).toBe("finished");
  expect(turn.finished()).toBe(true);
  expect(await turn.completion(completion())).toBeUndefined();
  expect(await turn.execute("draw", line, context)).toBe("disabled");
  expect(calls.map(({ name }) => name)).toEqual(["model", "finish"]);
  expect(sent).toHaveLength(1);
});

test.each(["cancel", "expire", "deny"] as const)(
  "%s while the room checks a model request disables the provider and tools",
  async (event) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(100);

    try {
      const permission = Promise.withResolvers<string>();

      const { turn, calls, cancel, sent, context } = start({
        room: () => permission.promise,
        expiresAt: 101,
      });

      const response = turn.completion(completion());
      expect(calls.map(({ name }) => name)).toEqual(["model"]);

      if (event === "cancel") {
        cancel.abort();
      } else if (event === "expire") {
        clock.mockReturnValue(101);
      }

      permission.resolve(event === "deny" ? "disabled" : "allowed");
      expect(await response).toBeUndefined();
      expect(await turn.execute("draw", line, context)).toBe("disabled");
      expect(sent).toHaveLength(0);
      expect(calls).toHaveLength(1);
    } finally {
      clock.mockRestore();
    }
  },
);

test("cancellation reaches the transport and discards its late answer", async () => {
  const answer = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<AbortSignal>();

  const { turn, cancel } = start({
    send: (request) => {
      started.resolve(request.signal);

      return answer.promise;
    },
  });

  const response = turn.completion(completion());
  const signal = await started.promise;
  cancel.abort();
  expect(signal.aborted).toBe(true);
  answer.resolve(new Response("late"));
  expect(await response).toBeUndefined();
});

test("a cancelled grant cannot accept a late room reply or finish", async () => {
  const answer = Promise.withResolvers<string>();
  const { turn, calls, cancel, context } = start({ room: () => answer.promise });
  const drawing = turn.execute("draw", line, context);
  expect(calls[0]?.signal.aborted).toBe(false);
  cancel.abort();
  expect(calls[0]?.signal.aborted).toBe(true);
  answer.resolve("committed");
  expect(await drawing).toBe("disabled");
  expect(await turn.execute("finish", {}, context)).toBe("disabled");
  expect(turn.finished()).toBe(false);
  expect(calls).toHaveLength(1);
});

test("a lost room answer closes the turn without retrying the write", async () => {
  const { turn, calls, context } = start({
    room: async () => {
      throw new Error("lost answer");
    },
  });

  await expect(turn.execute("draw", line, context)).rejects.toThrow("lost answer");
  expect(await turn.execute("draw", line, context)).toBe("disabled");
  expect(await turn.completion(completion())).toBeUndefined();
  expect(calls).toHaveLength(1);
});
