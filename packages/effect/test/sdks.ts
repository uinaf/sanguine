import { defineAgent as definePromiseAgent } from "@sanguine.build/client/agent";
import {
  type Change,
  defineCanvas,
  defineNode,
  field,
  type NodeOf,
} from "@sanguine.build/core/define";
import type { EditResult } from "@sanguine.build/client/canvas";
import { Effect, Layer, Option, Schema, Stream } from "effect";

import type { LiveCanvas } from "../../client/src/inside.ts";
import { openOn, startRun } from "../../client/src/inside.ts";
import type { newWires } from "../../client/test/harness.ts";
import { toPromiseAgent } from "../src/agent.ts";
import {
  CanvasClient,
  defineAgent,
  defineCanvas as defineEffectCanvas,
  defineNode as defineEffectNode,
} from "../src/effect.ts";
import { openIn } from "./live.ts";

const inside = { defaults: { week: 1 }, label: "title", size: { width: 180, height: 80 } } as const;

const PromiseTask = defineNode("task", {
  ...{ ...inside, fields: { title: field.string(), week: field.whole({ min: 1, max: 53 }) } },
});

const EffectTask = defineEffectNode("task", {
  ...inside,
  fields: {
    title: Schema.String,
    week: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 53 })),
  },
});

const noteSize = { width: 100, height: 100 };
const PromiseNote = defineNode("note", { fields: { text: field.string() }, size: noteSize });
const EffectNote = defineEffectNode("note", { fields: { text: Schema.String }, size: noteSize });

const PromisePlan = defineCanvas("plan", { nodes: [PromiseTask, PromiseNote] });
const EffectPlan = defineEffectCanvas("plan", { nodes: [EffectTask, EffectNote] });

const promiseTypes = { task: PromiseTask, note: PromiseNote };
const effectTypes = { task: EffectTask, note: EffectNote };

type PromiseCanvas = LiveCanvas<typeof PromisePlan>;

type TaskNode = NodeOf<typeof PromiseTask>;

type Changes = Change<"task"> | readonly [Change<"task">, ...ReadonlyArray<Change<"task">>];

type Wires = Pick<ReturnType<typeof newWires>, "tab">;

/** What a page can do with a canvas, with the same calls for both SDKs. */
export type Page = {
  readonly loaded: () => Promise<void>;
  readonly list: (where?: (node: TaskNode) => boolean) => Promise<ReadonlyArray<TaskNode>>;
  /** Null when there is no such task. */
  readonly get: (id: TaskNode["id"]) => Promise<TaskNode | null>;
  readonly leftOut: (type?: "task" | "note") => Promise<number>;
  readonly edit: (changes: Changes) => Promise<EditResult<unknown>>;
  readonly unsaved: () => Promise<ReturnType<PromiseCanvas["unsaved"]>>;
  readonly saveState: () => Promise<ReturnType<PromiseCanvas["saveState"]>>;
  readonly drop: (id: string) => Promise<void>;
  readonly sendAgain: PromiseCanvas["sendAgain"];
  readonly runs: () => Promise<ReturnType<PromiseCanvas["runs"]>>;
  readonly you: () => Promise<ReturnType<PromiseCanvas["you"]>>;
  readonly stop: PromiseCanvas["stop"];
  readonly undo: PromiseCanvas["undo"];
  readonly close: () => Promise<void>;
};

/** Each SDK, with the same definition and the same agent, written as its users write them. */
export type Sdk = {
  readonly name: string;
  readonly Task: Pick<typeof PromiseTask, "create" | "update" | "remove">;
  readonly open: (wires: Wires) => Promise<Page>;
  /** Moves each task by one week and gives the number of saved edits. An empty plan is a failure. */
  readonly runAgent: (wires: Wires) => Promise<{
    readonly loaded: Promise<void>;
    readonly run: (stopped: AbortSignal) => Promise<number>;
    /** The same as a run on the canvas, that a person can stop and undo. */
    readonly startRun: () => Promise<{
      readonly number: number;
      readonly work: (stopped: AbortSignal) => Promise<number>;
    }>;
    readonly close: () => Promise<void>;
  }>;
};

const promiseAgent = definePromiseAgent(PromisePlan, {
  name: "Planner",
  task: "Move every task one week later",
  run: async (plan, stopped) => {
    const tasks = plan.list(PromiseTask);
    let saved = 0;

    if (tasks.length === 0) {
      throw new Error("The plan is empty.");
    }

    for (const task of tasks) {
      stopped.throwIfAborted();

      const { status } = await plan.edit(PromiseTask.update(task, { week: task.week + 1 }));

      saved += status === "saved" ? 1 : 0;
    }

    return saved;
  },
});

const effectAgent = defineAgent(EffectPlan, {
  name: "Planner",
  task: "Move every task one week later",
  run: Effect.fn(function* (plan) {
    const tasks = yield* plan.list(EffectTask);
    let saved = 0;

    if (tasks.length === 0) {
      return yield* Effect.fail(new Error("The plan is empty."));
    }

    for (const task of tasks) {
      const { status } = yield* plan.edit(EffectTask.update(task, { week: task.week + 1 }));

      saved += status === "saved" ? 1 : 0;
    }

    return saved;
  }),
});

const promise: Sdk = {
  name: "the Promise SDK",
  Task: PromiseTask,
  open: async ({ tab }) => {
    const canvas = await openOn(PromisePlan, "plan", tab);

    return {
      loaded: () => canvas.loaded,
      list: async (where) => canvas.list(PromiseTask, where),
      get: async (id) => canvas.get(PromiseTask, id) ?? null,
      leftOut: async (type) => canvas.leftOut(type && promiseTypes[type]),
      edit: (changes) => canvas.edit(changes),
      unsaved: async () => canvas.unsaved(),
      saveState: async () => canvas.saveState(),
      ...{ drop: canvas.drop, sendAgain: canvas.sendAgain },
      ...{ stop: canvas.stop, undo: canvas.undo },
      runs: async () => canvas.runs(),
      you: async () => canvas.you(),
      close: async () => {
        await canvas[Symbol.asyncDispose]();
      },
    };
  },
  runAgent: async ({ tab }) => {
    const canvas = await openOn(PromisePlan, "plan", tab);

    return {
      loaded: canvas.loaded,
      run: (stopped) => promiseAgent.run(canvas, stopped),
      startRun: async () => {
        const run = await startRun(canvas, { name: promiseAgent.task });

        return {
          number: run.number,
          work: (stopped) => promiseAgent.run(run.canvas, stopped),
        };
      },
      close: async () => {
        await canvas[Symbol.asyncDispose]();
      },
    };
  },
};

const { runPromise } = Effect;

const newest = <Value>(all: Stream.Stream<Value>): Effect.Effect<Value> =>
  Stream.runHead(all).pipe(Effect.map(Option.getOrThrow));

const effect: Sdk = {
  name: "the Effect SDK",
  Task: EffectTask,
  open: async ({ tab }) => {
    const { canvas, close } = await openIn(
      EffectPlan,
      Layer.succeed(CanvasClient, {
        open: (plan, id, report) => openOn(plan, id, { ...tab, report }),
      }),
    );

    return {
      loaded: () => runPromise(canvas.loaded),
      list: (where) => runPromise(canvas.list(EffectTask, where)),
      get: (id) =>
        runPromise(
          canvas
            .get(EffectTask, id)
            .pipe(Effect.catchTag("NodeMissing", () => Effect.succeed(null))),
        ),
      leftOut: (type) => runPromise(canvas.leftOut(type && effectTypes[type])),
      edit: (changes) => runPromise(canvas.edit(changes)),
      unsaved: () => runPromise(canvas.watch((now) => now.unsaved()).pipe(newest)),
      saveState: () => runPromise(canvas.watch((now) => now.saveState()).pipe(newest)),
      drop: (id) => runPromise(canvas.drop(id)),
      sendAgain: (id) => runPromise(canvas.sendAgain(id)),
      runs: () => runPromise(canvas.watch((now) => now.runs()).pipe(newest)),
      you: () => runPromise(canvas.watch((now) => now.you()).pipe(newest)),
      stop: (run) => runPromise(canvas.stop(run)),
      undo: (run) => runPromise(canvas.undo(run)),
      close,
    };
  },
  runAgent: async ({ tab }) => {
    const canvas = await openOn(EffectPlan, "plan", tab);
    const agent = await runPromise(toPromiseAgent(effectAgent));

    return {
      loaded: canvas.loaded,
      run: (stopped) => agent.run(canvas, stopped),
      startRun: async () => {
        const run = await startRun(canvas, { name: agent.task });

        return {
          number: run.number,
          work: (stopped) => agent.run(run.canvas, stopped),
        };
      },
      close: async () => {
        await canvas[Symbol.asyncDispose]();
      },
    };
  },
};

export const sdks = [promise, effect];
