import {
  CanvasClient,
  type CanvasNotOpened,
  defineAgent,
  defineCanvas,
  defineNode,
  type EditRefused,
  type EditUndecided,
  field,
  mustSave,
  openCanvas,
} from "@sanguine.build/effect";
import { LocalServer, type ServerProblem } from "@sanguine.build/effect/server";
import { Effect, Schema, type Scope, Stream } from "effect";
import manifest from "effect/package.json" with { type: "json" };

const Task = defineNode("task", {
  fields: { title: Schema.String, week: Schema.Int, done: field.boolean() },
  defaults: { done: false },
  label: "title",
  size: { width: 180, height: 80 },
});

const Plan = defineCanvas("plan", { nodes: [Task] });

export const page: Effect.Effect<
  void,
  CanvasNotOpened | EditRefused | EditUndecided,
  CanvasClient | Scope.Scope
> = Effect.gen(function* () {
  const plan = yield* openCanvas(Plan);

  yield* plan.loaded;
  yield* plan.edit(Task.create({ title: "Ship", week: 10 })).pipe(mustSave);
  yield* plan.watch((now) => now.list(Task)).pipe(Stream.take(1), Stream.runDrain);
});

export const planner = defineAgent(Plan, {
  name: "Planner",
  task: "Move every task one week later",
  run: Effect.fn(function* (plan) {
    const tasks = yield* plan.list(Task);

    return yield* Effect.forEach(tasks, (task) =>
      plan.edit(Task.update(task, { week: task.week + 1 })),
    );
  }),
});

export const server: Effect.Effect<never, ServerProblem> = LocalServer.launch({
  canvases: [Plan],
  agents: [planner],
});

const { _tag, message } = await Effect.runPromise(
  page.pipe(
    Effect.scoped,
    Effect.provideService(CanvasClient, {
      open: () => Promise.reject(new Error("there is no server")),
    }),
    Effect.flip,
  ),
);

console.log(JSON.stringify({ version: manifest.version, _tag, message }));
