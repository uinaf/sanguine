import { Context, Effect } from "effect";

import { defineAgent } from "../src/effect.ts";
import { LocalServer, runMain } from "../src/server.ts";
import { Plan, Task } from "./plan.ts";

export class Step extends Context.Service<Step, { readonly weeks: number }>()("Step") {}

export const maker = defineAgent(Plan, {
  name: "Maker",
  task: "Make a task",
  run: Effect.fn(function* (plan) {
    const { weeks } = yield* Step;

    yield* plan.edit(Task.create({ title: "Ship", week: weeks }));
  }),
});

const sleeper = defineAgent(Plan, {
  name: "Sleeper",
  task: "Wait for ever",
  run: () => Effect.never.pipe(Effect.onInterrupt(() => Effect.log("the sleeper was woken"))),
});

export function serve(port: string | undefined, how?: string): void {
  if (how === "broken") {
    runMain(Effect.die(new Error("a mistake in the program")));
  } else {
    runMain(
      LocalServer.launch({
        ...{ canvases: [Plan], agents: [maker, sleeper], port: Number(port) },
        ...(how === "for two" && { people: [{ name: "Ada" }, { name: "Ben" }] }),
        ...(how === "with a page" && {
          page: async () => ({
            middlewares: (_, response) => {
              response.end("the page");
            },
            close: () => new Promise(() => {}),
          }),
        }),
      }).pipe(Effect.provideService(Step, { weeks: 7 })),
    );
  }
}
