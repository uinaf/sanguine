import { expect, test } from "vite-plus/test";

import { decide, empty, type Histories, isDoneBy, type Task, taskOf } from "../src/canvas.ts";

const undo = (run: number, history: string): Task => taskOf({ kind: "undo", target: run }, history);

const end = (history: string): Task =>
  taskOf({ kind: "end", target: 5, reason: "stopped" }, history);

const undone = { about: "undo run 5" };

const backTo = (...positions: ReadonlyArray<number>): Histories => ({
  history: `h${positions.length + 1}`,
  restores: positions.map((position, index) => ({ history: `h${index + 1}`, backTo: position })),
});

test("an undo of another run with the same number says nothing about a lost one", () => {
  expect(isDoneBy(undo(5, "h1"), undone, backTo(3))).toBe(false);
  expect(isDoneBy(undo(5, "h2"), undone, backTo(3))).toBe(true);
});

test("a run from before the cut is the same run in both histories", () => {
  expect(isDoneBy(undo(5, "h1"), undone, backTo(5))).toBe(true);
  expect(isDoneBy(undo(5, "h1"), undone, backTo(5, 4))).toBe(false);
  expect(isDoneBy(undo(5, "h2"), undone, backTo(3, 5))).toBe(true);
  expect(isDoneBy(undo(5, "unknown"), undone, backTo(5))).toBe(false);
});

test("the judge takes no lost undo and no lost end for another run with the same number", () => {
  const bot = { id: "bot", agent: { personId: "ann" } };
  const before = { ...empty, ...backTo(3), head: 4 };
  const start = taskOf({ kind: "start", name: "Tidy up", plannedObjects: 0 });
  const begun = decide(before, { sender: bot, task: start });

  if (!begun.ok) {
    throw new Error("the run did not start");
  }

  const ask = (task: Task) => decide(begun.canvas, { sender: { id: "ann" }, task });

  expect(ask(undo(5, "h1"))).toEqual({ ok: false, reasons: new Set(["runMissing"]) });
  expect(ask(end("h1"))).toEqual({ ok: false, reasons: new Set(["runEnded"]) });
  expect(ask(undo(5, "h2")).ok).toBe(true);
  expect(ask(end("h2")).ok).toBe(true);
});
