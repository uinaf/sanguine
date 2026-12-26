import { env } from "cloudflare:workers";
import { Context, Effect, Layer, Schema } from "effect";

import { type Bindings, cloudflareServer } from "../src/cloudflare.ts";
import { defineAgent, defineCanvas, defineNode } from "../src/effect.ts";
import { Plan, Task } from "./plan.ts";

class Model extends Context.Service<Model, { readonly ask: Effect.Effect<string> }>()("Model") {
  static readonly live = Layer.effect(
    Model,
    Effect.gen(function* () {
      const key = env["MODEL_KEY"];

      if (key === undefined) {
        return yield* Effect.fail(new Error("MODEL_KEY is not set."));
      }

      const { readable, writable } = new TransformStream<string, string>();
      const writer = writable.getWriter();
      const reader = readable.getReader();

      yield* Effect.acquireRelease(Effect.log("the model is open"), () =>
        Effect.log("the model is closed"),
      );

      return {
        ask: Effect.promise(async () => {
          void writer.write(`Asked with ${key}`);

          return (await reader.read()).value ?? "";
        }),
      };
    }),
  );
}

const Other = defineCanvas("other", {
  nodes: [
    defineNode("task", {
      fields: { title: Schema.String },
      size: { width: 180, height: 80 },
    }),
  ],
});

const asker = defineAgent(Plan, {
  name: "Asker",
  task: "Ask the model",
  run: Effect.fn(function* (plan) {
    const { ask } = yield* Model;

    yield* plan.edit(Task.create({ title: yield* ask, week: 7 }));
  }),
});

const neighbour = defineAgent(Other, {
  name: "Neighbour",
  task: "Ask the model from another canvas",
  run: Effect.fn(function* () {
    const { ask } = yield* Model;

    return yield* ask;
  }),
});

const sleeper = defineAgent(Plan, {
  name: "Sleeper",
  task: "Wait for ever",
  run: Effect.fn(function* () {
    yield* Model;

    return yield* Effect.never;
  }),
});

const app = cloudflareServer({
  canvases: [Plan, Other],
  agents: [asker, neighbour, sleeper],
  layer: Model.live,
  person: (request: Request, _: Bindings) =>
    Effect.succeed(new URL(request.url).searchParams.has("nobody") ? null : { id: "ann" }),
});

export const { Canvas } = app;

export default { fetch: app.fetch };
