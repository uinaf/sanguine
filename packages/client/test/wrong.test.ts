import type { field } from "@sanguine.build/core/define";
import { defineNode, type NodeOf } from "@sanguine.build/core/define";
import { expect, test } from "vite-plus/test";

import { defineAgent } from "../src/agent.ts";
import { openCanvas } from "../src/browser/browser.ts";
import type { EditResult } from "../src/canvas.ts";
import type { Kept, LiveCanvas, WriteResult } from "../src/inside.ts";
import type { Note } from "./plan.ts";
import { Plan, Task } from "./plan.ts";

const Sticker = defineNode("sticker", { fields: {}, size: { width: 1, height: 1 } });

type Live = LiveCanvas<typeof Plan>;

const uses = (canvas: Live, task: NodeOf<typeof Task>, note: NodeOf<typeof Note>) => [
  // @ts-expect-error the plan has no stickers
  () => canvas.edit(Sticker.create({})),
  // @ts-expect-error one of the two is no node of the plan
  () => canvas.edit([Task.create({ title: "fine" }), Sticker.create({})]),
  // @ts-expect-error the plan has no stickers
  () => canvas.list(Sticker),
  // @ts-expect-error the id of a note
  () => canvas.get(Task, note.id),
  // @ts-expect-error an update needs the node that was read
  () => canvas.edit(Task.update(task.id, { week: 3 })),
  // @ts-expect-error a note is no task
  () => canvas.edit(Task.update(note, { week: 3 })),
  // @ts-expect-error nothing can call an edit back
  () => canvas.edit(Task.remove(task), { signal: AbortSignal.timeout(1) }),
  // @ts-expect-error only a run can be undone
  () => canvas.undo(task),
  // @ts-expect-error a hold takes a list
  () => canvas.hold(task.id),
  // @ts-expect-error a node that was read does not change
  () => (task.week = 3),
  // @ts-expect-error a pass as a text runs out, so it is a function
  () => openCanvas(Plan, { getPass: "abc" }),
  () =>
    defineAgent(Plan, {
      ...{ name: "planner", task: "Move by a week" },
      // @ts-expect-error the plan of this agent has no stickers
      run: (plan) => plan.edit(Sticker.create({})),
    }),
  // @ts-expect-error a fraction cannot be stored
  () => "number" satisfies keyof typeof field,
];

type Answer = EditResult<ReadonlyArray<string>>;

const answers = [
  // @ts-expect-error a refused edit has no nodes
  (answer: Answer): { nodes: unknown } => answer,
  (answer: Answer): { nodes: unknown } =>
    // @ts-expect-error an undecided edit has none either
    answer.status === "refused" ? { nodes: [] } : answer,
  // @ts-expect-error a saved request has no message
  (answer: WriteResult): { message: string } => answer,
  // @ts-expect-error a node that somebody removed has no field
  (kept: Kept<typeof Plan>): { field: string } => kept,
];

test("wrong uses of the Promise SDK do not compile", () => {
  expect(uses).toBeTypeOf("function");
  expect(answers).toHaveLength(4);
});
