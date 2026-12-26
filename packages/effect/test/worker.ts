import { env } from "cloudflare:workers";
import { Context, Effect, Layer } from "effect";

import { type Bindings, cloudflareServer } from "../src/cloudflare.ts";
import { defineAgent } from "../src/effect.ts";
import { Other, Plan, Task } from "./plan.ts";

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
  task: "Write what the model says on the first task, and stay",
  run: Effect.fn(function* (other) {
    const { ask } = yield* Model;
    let [task] = yield* other.list(Task);

    while (task === undefined) {
      yield* Effect.sleep("20 millis");
      [task] = yield* other.list(Task);
    }

    yield* other.edit(Task.update(task, { title: yield* ask }));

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

export { Checker } from "@sanguine.build/cloudflare/checker";

export default { fetch: app.fetch };
