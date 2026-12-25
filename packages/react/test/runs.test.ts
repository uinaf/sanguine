import { openOn } from "@sanguine.build/client/inside";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { answer, entries, newDevice, newWires, welcome } from "../../client/test/harness.ts";
import { bytesOf, created, ended, entry, fieldSet, started } from "../../core/test/words.ts";
import { Around } from "../src/hooks.ts";
import { type AgentRun, useAgentRuns, useYou } from "../src/react.ts";

const Task = defineNode("task", {
  fields: { week: field.whole() },
  size: { width: 180, height: 80 },
});

const Plan = defineCanvas("plan", { nodes: [Task] });
const planner = "planner 2/ann";
const place = { x: 0, y: 0, width: 180 * 64, height: 80 * 64 };

const log = [
  entry("S1/s", "ann", [created("one", { ...place, week: 1 }, "task")]),
  started("P1/p", planner, "Move by a week", 1),
  entry("P2/p", planner, [fieldSet("one", "week", 2, 1, "ann")]),
  started("Q1/q", "helper 4/ann", "Look around", 0),
];

test("a page has each run of an agent, and what a person can do with it now", async () => {
  const window = new Window();

  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const wires = newWires(newDevice());
  const open = await openOn(Plan, "plan", wires.tab);
  const root = createRoot(document.createElement("main"));
  let runs: ReadonlyArray<AgentRun> = [];
  let you: string | undefined;

  const Reads = () => {
    runs = useAgentRuns(Plan);
    you = useYou()?.id;

    return null;
  };

  onTestFinished(async () => {
    await act(async () => {
      root.unmount();
    });
    await open[Symbol.asyncDispose]();
    vi.unstubAllGlobals();
  });

  const says = () =>
    runs.map(
      ({ name, state, waiting, canStop, canUndo }) =>
        `${name}: ${state.case}, waits for ${waiting ?? "nothing"},${canStop ? " stop" : ""}${canUndo ? " undo" : ""}`,
    );

  await act(async () => {
    root.render(createElement(Around, { value: open }, createElement(Reads)));
  });
  expect(you).toBeUndefined();

  const line = await wires.line(0);

  await act(async () => {
    line.tell(welcome(log.length));
    line.tell(entries(0, ...log.map(bytesOf)));
    await open.loaded;
  });
  expect(you).toBe(open.you()?.id);
  expect(says()).toEqual([
    "Look around: open, waits for nothing, stop",
    "Move by a week: open, waits for nothing, stop undo",
  ]);

  await act(async () => {
    void runs[1]?.stop();
    await vi.waitFor(() => {
      expect(open.runs()[1]?.waiting).toBe("stop");
    });
  });
  expect(says()[1]).toBe("Move by a week: open, waits for stop,");

  await act(async () => {
    await vi.waitFor(() => {
      expect(line.said.filter(({ kind }) => kind.case === "edit")).toHaveLength(1);
    });
    line.tell(answer(1, { case: "saved", value: { position: 5 } }));
    line.tell(entries(4, bytesOf(ended("A1/a", "ann", 2, "stopped"))));
    await vi.waitFor(() => {
      expect(open.runs()[1]?.state.case).toBe("ended");
    });
  });
  expect(says()[1]).toBe("Move by a week: ended, waits for nothing, undo");

  await act(async () => {
    void runs[1]?.undo();
    await vi.waitFor(() => {
      expect(open.runs()[1]?.waiting).toBe("undo");
    });
  });
  expect(says()[1]).toBe("Move by a week: ended, waits for undo,");
});
