import { openOn } from "@sanguine.build/client/inside";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";
import { ReconnectReason } from "@sanguine.build/proto/v1";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { entries, newDevice, newWires, welcome } from "../../client/test/harness.ts";
import { trappingCore } from "../../room/test/harness.ts";
import { bytesOf, created, entry } from "../../core/test/words.ts";
import { agentsEveryMs } from "../src/budget.ts";
import { Around } from "../src/hooks.ts";
import { type Agent, useAgents } from "../src/react.ts";

const Task = defineNode("task", {
  fields: { title: field.string() },
  size: { width: 180, height: 80 },
});

const Plan = defineCanvas("plan", { nodes: [Task] });

const planner = { canvas: "plan", name: "Planner", task: "Plan", isWorking: false };
const stranger = { canvas: "other", name: "Stranger", task: "Nothing here", isWorking: false };

function newServer() {
  const server = { isWorking: false, isDown: false, isBroken: false, asked: 0, started: 0 };

  const answer = async (path: string, options?: RequestInit): Promise<Response> => {
    if (server.isDown) {
      throw new TypeError("fetch failed");
    }

    if (options?.method !== "POST") {
      server.asked += 1;

      if (server.isBroken) {
        return new Response("Something broke.", { status: 500 });
      }

      return Response.json([{ ...planner, isWorking: server.isWorking }, stranger]);
    }

    expect(path).toBe("/sanguine/agents/Planner");

    if (server.isWorking) {
      return new Response("Planner still works.", { status: 409 });
    }

    server.started += 1;
    server.isWorking = true;

    return new Response("Planner starts.", { status: 202 });
  };

  return Object.assign(server, { answer });
}

const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(() => {
      setImmediate(resolve);
    });
  });

async function openTab(wires = newWires(newDevice())) {
  const open = await openOn(Plan, "plan", wires.tab);
  const root = createRoot(document.createElement("main"));
  let agents: ReadonlyArray<Agent> = [];

  const Reads = () => {
    agents = useAgents();

    return null;
  };

  await act(async () => {
    root.render(createElement(Around, { value: open }, createElement(Reads), createElement(Reads)));
  });

  const leave = () =>
    act(async () => {
      root.unmount();
    });

  onTestFinished(async () => {
    await leave();
    await open[Symbol.asyncDispose]();
  });

  const connect = async () => {
    const line = await wires.line(0);

    await act(async () => {
      line.tell(welcome(0));
      await open.loaded;
    });
  };

  const hears = async () => {
    const line = await wires.line(0);
    const size = { width: 180 * 64, height: 80 * 64 };

    await act(async () => {
      line.tell(
        entries(
          0,
          bytesOf(entry("S1/s", "ann", [created("a", { ...size, title: "Paint" }, "task")])),
        ),
      );
      await settle();
    });
  };

  const getsTooOld = async () => {
    const line = await wires.line(0);

    await act(async () => {
      line.tell({ case: "reconnect", value: { reason: ReconnectReason.pageTooOld } });
      await settle();
    });
  };

  const says = () =>
    agents.map(
      ({ name, isWorking, canStart }) =>
        `${name} ${isWorking ? "works" : canStart ? "can start" : "waits"}`,
    );

  const start = async () => {
    let answer: string | null | undefined;

    await act(async () => {
      answer = await agents[0]?.start();
    });

    return answer;
  };

  return { open, says, start, connect, hears, getsTooOld, leave };
}

async function setUp() {
  const window = new Window();
  const server = newServer();
  const problems: Array<Error> = [];

  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("fetch", server.answer);
  vi.stubGlobal("reportError", (problem: Error) => problems.push(problem));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onTestFinished(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    expect(problems).toEqual([]);
  });

  return { window, server, problems };
}

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

test("a page shows only the agents of its canvas, and asks again only while one works", async () => {
  const { server } = await setUp();
  const ann = await openTab();

  await ann.connect();
  expect(ann.says()).toEqual(["Planner can start"]);

  const before = server.asked;

  await pass(60 * agentsEveryMs);
  expect(server.asked).toBe(before);
  expect(await ann.start()).toBeNull();
  expect(ann.says()).toEqual(["Planner works"]);
  await pass(3 * agentsEveryMs);
  expect(server.asked).toBe(before + 4);
  server.isWorking = false;
  await pass(agentsEveryMs);
  expect(ann.says()).toEqual(["Planner can start"]);
  await pass(60 * agentsEveryMs);
  expect(server.asked).toBe(before + 5);
});

test("another page sees after a change that an agent works, and later that it has ended", async () => {
  const { server } = await setUp();
  const [ann, bob] = [await openTab(), await openTab()];

  await ann.connect();
  await bob.connect();
  await ann.start();
  await bob.hears();
  await pass(agentsEveryMs);
  expect(bob.says()).toEqual(["Planner works"]);
  server.isWorking = false;
  await pass(agentsEveryMs);
  expect(bob.says()).toEqual(["Planner can start"]);
});

test("a page looks again when a person comes back to it", async () => {
  const { window, server } = await setUp();
  const ann = await openTab();

  await ann.connect();
  server.isWorking = true;
  await act(async () => {
    window.dispatchEvent(new window.Event("focus"));
  });
  expect(ann.says()).toEqual(["Planner works"]);
});

test("an agent cannot start without a connection or beside an unsaved change", async () => {
  const { server } = await setUp();
  const ann = await openTab();

  expect(ann.says()).toEqual(["Planner waits"]);
  expect(await ann.start()).toBe("There is no connection, so Planner cannot start.");
  await ann.connect();
  await act(async () => {
    void ann.open.edit(Task.create({ title: "Paint" }));
    await settle();
  });
  expect(ann.says()).toEqual(["Planner waits"]);
  expect(await ann.start()).toBe("Your last change is not saved yet. Start Planner when it is.");
  expect(server.started).toBe(0);
});

test("an agent cannot start on a page that is too old to show its work", async () => {
  const { server } = await setUp();
  const ann = await openTab();

  await ann.connect();
  await ann.getsTooOld();
  expect(ann.says()).toEqual(["Planner waits"]);
  expect(await ann.start()).toBe("This page is too old, so Planner cannot start. Reload it.");
  expect(server.started).toBe(0);
});

test("an agent waits for the page to read past a saved change that stopped it twice", async () => {
  const { server } = await setUp();
  let stops = true;

  const wires = newWires(newDevice(), () =>
    trappingCore((input) => stops && input.case === "load"),
  );

  const ann = await openTab(wires);
  const row = entries(0, bytesOf(entry("S1/s", "ann", [created("a", { title: "Paint" }, "task")])));

  await ann.connect();
  expect(ann.says()).toEqual(["Planner can start"]);

  for (const [index, ms] of [0, 1000, 3000].entries()) {
    stops = index < 2;
    await act(async () => {
      wires.clock.pass(ms);
      await settle();
      const line = await wires.line(index);

      if (index > 0) {
        line.tell(welcome(1));
      }

      line.tell(row);
      await settle();
    });

    if (index === 1) {
      expect(ann.says()).toEqual(["Planner waits"]);
      expect(await ann.start()).toBe(
        "A saved change stops this page, so Planner cannot start yet.",
      );
      expect(server.started).toBe(0);
    }
  }

  expect(ann.says()).toEqual(["Planner can start"]);
});

test("a page asks again after an answer that it cannot read", async () => {
  const { server, problems } = await setUp();
  const ann = await openTab();

  await ann.connect();
  await ann.start();
  server.isBroken = true;
  await pass(agentsEveryMs);
  expect(problems.splice(0).map(({ message }) => message)).toEqual([
    "GET /sanguine/agents was answered with 500. Is this startLocalServer?",
  ]);
  server.isBroken = false;
  server.isWorking = false;
  await pass(agentsEveryMs);
  expect(ann.says()).toEqual(["Planner can start"]);
});

test("a refused start says why, and a server that is gone too", async () => {
  const { server } = await setUp();
  const ann = await openTab();

  await ann.connect();
  server.isWorking = true;
  expect(await ann.start()).toBe("Planner still works.");
  expect(ann.says()).toEqual(["Planner works"]);
  server.isDown = true;
  expect(await ann.start()).toBe(
    "The server did not answer. Look if Planner works before you start it again.",
  );
  expect(ann.says()).toEqual(["Planner can start"]);
});

test("a page that no longer shows the agents asks no more", async () => {
  const { server } = await setUp();
  const ann = await openTab();

  await ann.connect();
  await ann.start();
  await ann.leave();

  const before = server.asked;

  await pass(10 * agentsEveryMs);
  expect(server.asked).toBe(before);
});

test("a page that opened without a server has the agents once it is connected", async () => {
  const { server } = await setUp();

  server.isDown = true;

  const ann = await openTab();

  expect(ann.says()).toEqual([]);
  server.isDown = false;
  await ann.connect();
  expect(ann.says()).toEqual(["Planner can start"]);
});
