import type { Effect, Scope, Stream } from "effect";
import { expect, test } from "vite-plus/test";

import type { LiveCanvas, NodeId, NodeOf, WriteResult } from "../src/effect.ts";
import type { Now } from "../src/canvas.ts";
import { defineNode } from "../src/effect.ts";
import type { Plan } from "./plan.ts";
import { Task } from "./plan.ts";

const Sticker = defineNode("sticker", { fields: {}, size: { width: 1, height: 1 } });

type Live = LiveCanvas<typeof Plan>;

type TaskNode = NodeOf<typeof Task>;

type Method = Exclude<keyof Live, "canvas" | "id" | "loaded">;

type Row = readonly [unknown, ...ReadonlyArray<unknown>];

const methods = (canvas: Live, task: TaskNode, note: NodeId<"note">) =>
  ({
    get: [
      // @ts-expect-error a text is no id before a node had it
      () => canvas.get(Task, "one"),
      // @ts-expect-error the id of a note
      () => canvas.get(Task, note),
      // @ts-expect-error the node can be missing
      (): Effect.Effect<TaskNode> => canvas.get(Task, task.id),
    ],
    list: [
      // @ts-expect-error a task has no text
      () => canvas.list(Task, ({ text }) => text === ""),
      // @ts-expect-error a list belongs to everybody who reads it
      (): Effect.Effect<Array<TaskNode>> => canvas.list(Task),
    ],
    leftOut: [
      // @ts-expect-error the plan has no stickers
      () => canvas.leftOut(Sticker),
      // @ts-expect-error the type itself, and not its name
      () => canvas.leftOut("task"),
    ],
    initialize: [
      // @ts-expect-error a node alone is no create
      () => canvas.initialize(task),
    ],
    edit: [
      // @ts-expect-error the node alone is no change
      () => canvas.edit(task),
      // @ts-expect-error it can be refused
      (): Effect.Effect<{ status: "saved" }> => canvas.edit(Task.remove(task)),
    ],
    watch: [
      // @ts-expect-error the plan has no stickers
      () => canvas.watch((now) => now.list(Sticker)),
      // @ts-expect-error what a watch reads cannot change the canvas
      () => canvas.watch((now) => ({ now }) satisfies { now: { edit: unknown } }),
      // @ts-expect-error at first nobody knows who this is
      (): Stream.Stream<{ id: string }> => canvas.watch((now) => now.you()),
    ],
    stop: [
      // @ts-expect-error the number of the run
      () => canvas.stop("2"),
      // @ts-expect-error the answer comes later
      (): WriteResult => canvas.stop(2),
    ],
    undo: [
      // @ts-expect-error the number of the run
      () => canvas.undo("2"),
      // @ts-expect-error only a run can be undone
      () => canvas.undo(task),
    ],
    hold: [
      // @ts-expect-error a text is no id before a node had it
      () => canvas.hold(["one"]),
      // @ts-expect-error a hold takes a list
      () => canvas.hold(task.id),
      // @ts-expect-error it ends with a scope, so it needs one
      (): Effect.Effect<unknown> => canvas.hold([task.id]),
    ],
    drop: [
      // @ts-expect-error the id of the unsaved work
      () => canvas.drop(1),
    ],
    sendAgain: [
      // @ts-expect-error the id of the unsaved work
      () => canvas.sendAgain(1),
      // @ts-expect-error the work can be gone
      (): Effect.Effect<unknown> => canvas.sendAgain("A/1"),
    ],
  }) satisfies Record<Method, Row>;

type Changing = "edit" | "hold" | "stop" | "undo" | "drop" | "sendAgain";

/** Does not compile once a watch can call one of them. */
export const calledInWatch: Record<keyof Now<typeof Plan> & Changing, never> = {};

/** What `hold` needs, so that the row above fails for that reason alone. */
export const held = (canvas: Live, task: TaskNode): Effect.Effect<unknown, never, Scope.Scope> =>
  canvas.hold([task.id]);

test("wrong uses of each method of the Effect SDK do not compile", () => {
  expect(methods).toBeTypeOf("function");
});
