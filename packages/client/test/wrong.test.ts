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

type Method = Exclude<keyof Live, "canvas" | "id" | "loaded">;

type Row = readonly [unknown, ...ReadonlyArray<unknown>];

const methods = (canvas: Live, task: NodeOf<typeof Task>, note: NodeOf<typeof Note>) =>
  ({
    get: [
      // @ts-expect-error a text is no id before a node had it
      () => canvas.get(Task, "one"),
      // @ts-expect-error nobody knows if the node is there
      (): NodeOf<typeof Task> => canvas.get(Task, task.id),
    ],
    list: [
      // @ts-expect-error a task has no text
      () => canvas.list(Task, ({ text }) => text === ""),
      // @ts-expect-error a list belongs to everybody who reads it
      (): Array<NodeOf<typeof Task>> => canvas.list(Task),
    ],
    leftOut: [
      // @ts-expect-error the plan has no stickers
      () => canvas.leftOut(Sticker),
      // @ts-expect-error the type itself, and not its name
      () => canvas.leftOut("task"),
    ],
    initialize: [
      // @ts-expect-error a node alone is no create
      () => canvas.initialize(note),
    ],
    edit: [
      // @ts-expect-error the node alone is no change
      () => canvas.edit(note),
      async (): Promise<{ week: number }> => {
        const answer = await canvas.edit(Task.remove(task));

        // @ts-expect-error a removed node has no week
        return answer.status === "saved" ? answer.nodes[0] : { week: 1 };
      },
    ],
    subscribe: [
      // @ts-expect-error a listener is a function
      () => canvas.subscribe("changed"),
      // @ts-expect-error it hears what changed, and not the nodes
      () => canvas.subscribe((nodes: ReadonlyArray<string>) => nodes),
    ],
    saveState: [
      // @ts-expect-error there is no such state
      () => canvas.saveState().state === "lost",
    ],
    unsaved: [
      // @ts-expect-error only drop takes something off the list
      (): Array<unknown> => canvas.unsaved(),
    ],
    runs: [
      // @ts-expect-error a run is not stopped by hand
      () => canvas.runs().map((run) => (run.canStop = false)),
    ],
    you: [
      // @ts-expect-error at first nobody knows who this is
      () => canvas.you().id,
    ],
    stop: [
      // @ts-expect-error the number of the run
      () => canvas.stop("2"),
      // @ts-expect-error the run itself is not its number
      () => canvas.runs().map((run) => canvas.stop(run)),
    ],
    undo: [
      // @ts-expect-error the number of the run
      () => canvas.undo("2"),
      // @ts-expect-error the answer comes later
      (): WriteResult => canvas.undo(2),
    ],
    hold: [
      // @ts-expect-error a text is no id before a node had it
      () => canvas.hold(["one"]),
      // @ts-expect-error the id, and not the node
      () => canvas.hold([task]),
    ],
    drop: [
      // @ts-expect-error the id of the unsaved work
      () => canvas.drop(1),
      // @ts-expect-error the id, and not the work
      () => canvas.unsaved().map((work) => canvas.drop(work)),
    ],
    sendAgain: [
      // @ts-expect-error the id of the unsaved work
      () => canvas.sendAgain(1),
      // @ts-expect-error it can be refused again
      (): Promise<{ status: "saved" }> => canvas.sendAgain("A/1"),
    ],
    [Symbol.asyncDispose]: [
      // @ts-expect-error it has closed only later
      (): void => canvas[Symbol.asyncDispose](),
    ],
  }) satisfies Record<Method, Row>;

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
  expect(methods).toBeTypeOf("function");
  expect(answers).toHaveLength(4);
});
