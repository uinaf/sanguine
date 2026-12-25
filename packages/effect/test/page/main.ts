import { Effect, Schema, Stream } from "effect";

import { CanvasClient } from "../../src/browser.ts";
import { defineCanvas, defineNode, mustSave, openCanvas } from "../../src/effect.ts";

const Task = defineNode("task", {
  fields: { title: Schema.String, week: Schema.Int },
  label: "title",
  size: { width: 180, height: 80 },
});

const Plan = defineCanvas("plan", { nodes: [Task] });
const asked = new URLSearchParams(location.search);
const coreUrl = asked.get("core");

const addOne = Effect.gen(function* () {
  const plan = yield* openCanvas(Plan);

  yield* plan.loaded;

  const before = (yield* plan.list(Task)).length;

  yield* plan.edit(Task.create({ title: "Ship", week: 10 + before })).pipe(mustSave);

  const weeks = yield* plan
    .watch((now) => now.list(Task).map(({ week }) => week))
    .pipe(Stream.take(1), Stream.runCollect);

  return `${before} before, now the weeks ${weeks
    .flat()
    .toSorted((a, b) => a - b)
    .join(" and ")}`;
}).pipe(Effect.scoped);

document.title = await Effect.runPromise(
  addOne.pipe(
    Effect.catchTag("CanvasNotOpened", ({ message }) => Effect.succeed(message)),
    Effect.provide(CanvasClient.browser(coreUrl === null ? {} : { coreUrl })),
  ),
);
