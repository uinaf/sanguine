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

      let isOpen = true;

      yield* Effect.acquireRelease(Effect.log("the model is open"), () => {
        isOpen = false;

        return Effect.log("the model is closed");
      });

      return { ask: Effect.sync(() => (isOpen ? `Asked with ${key}` : "Asked too late")) };
    }),
  );
}

const Note = defineNode("task", {
  fields: { title: Schema.String },
  size: { width: 180, height: 80 },
});

const Other = defineCanvas("other", { nodes: [Note] });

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
  task: "Ask the model once there is a task, and stay",
  run: Effect.fn(function* (other) {
    const { ask } = yield* Model;

    while ((yield* other.list(Note)).length === 0) {
      yield* Effect.sleep("20 millis");
    }

    yield* other.edit(Note.create({ title: yield* ask }));

    return yield* Effect.never;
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
  person: Effect.fn(function* (request: Request, _: Bindings) {
    const { searchParams } = new URL(request.url);

    if (searchParams.has("broken")) {
      return yield* Effect.die(new Error("nobody can say who this is"));
    }

    return searchParams.has("nobody") ? null : { id: "ann" };
  }),
});

export const { Canvas } = app;

export default { fetch: app.fetch };
