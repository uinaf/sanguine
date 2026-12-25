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
let tries = 0;

const open = Effect.suspend(() => {
  tries += 1;

  return asked.has("hurry") && tries === 1
    ? openCanvas(Plan).pipe(Effect.timeout("1 millis"))
    : openCanvas(Plan);
}).pipe(Effect.retry({ times: 1, while: ({ _tag }) => _tag === "TimeoutError" }));

const addOne = Effect.gen(function* () {
  const plan = yield* open;

  yield* plan.loaded;

  const before = (yield* plan.list(Task)).length;

  yield* plan.edit(Task.create({ title: "Ship", week: 10 + before })).pipe(mustSave);

  const weeks = yield* plan
    .watch((now) => now.list(Task).map(({ week }) => week))
    .pipe(Stream.take(1), Stream.runCollect);

  return `${before} before, now the weeks ${weeks
    .flat()
    .toSorted((a, b) => a - b)
    .join(" and ")}${tries === 1 ? "" : `, after ${tries} tries`}`;
}).pipe(Effect.scoped);

document.title = await Effect.runPromise(
  addOne.pipe(
    Effect.catchTag(["CanvasNotOpened", "TimeoutError"], ({ message }) => Effect.succeed(message)),
    Effect.provide(CanvasClient.browser(coreUrl === null ? {} : { coreUrl })),
  ),
);
