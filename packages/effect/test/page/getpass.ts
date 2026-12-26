import { Effect, Schema } from "effect";

import { CanvasClient } from "../../src/browser.ts";
import { defineCanvas, defineNode, mustSave, openCanvas } from "../../src/effect.ts";

const Task = defineNode("task", {
  fields: { title: Schema.String, week: Schema.Int },
  label: "title",
  size: { width: 180, height: 80 },
});

const Plan = defineCanvas("plan", { nodes: [Task] });
const Other = defineCanvas("other", { nodes: [Task] });

const asked = new URLSearchParams(location.search);
const server = asked.get("server") ?? "";
const calls: Array<string> = [];

const getPass = async (name: string, id: string) => {
  calls.push(`${name}:${id}`);

  const response = await fetch(
    `/pass?name=${encodeURIComponent(name)}&id=${encodeURIComponent(id)}`,
  );

  if (response.status === 403) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`no pass: ${response.status}`);
  }

  return response.text();
};

const url = (name: string) => `${server}/sanguine/canvas/${encodeURIComponent(name)}`;

const waitForRenewal = Effect.promise(async () => {
  const started = Date.now();

  while (
    calls.filter((each) => each === "plan:a").length < 2 ||
    calls.filter((each) => each === "other:b").length < 2
  ) {
    if (Date.now() - started > 10_000) {
      throw new Error(`no renewal: ${calls.join(", ")}`);
    }

    await new Promise((resolve) => {
      setTimeout(resolve, 25);
    });
  }
});

const page = Effect.gen(function* () {
  const [plan, other] = yield* Effect.all(
    [openCanvas(Plan, { id: "a" }), openCanvas(Other, { id: "b" })],
    { concurrency: "unbounded" },
  );

  yield* Effect.all([plan.loaded, other.loaded], { concurrency: "unbounded" });
  yield* Effect.all(
    [
      plan.edit(Task.create({ title: "plan one", week: 1 })).pipe(mustSave),
      other.edit(Task.create({ title: "other one", week: 2 })).pipe(mustSave),
    ],
    { concurrency: "unbounded" },
  );

  const [planTask] = yield* plan.list(Task);
  const [otherTask] = yield* other.list(Task);

  if (planTask === undefined || otherTask === undefined) {
    throw new Error("a new task is missing");
  }

  yield* waitForRenewal;
  yield* Effect.all(
    [
      plan.edit(Task.update(planTask, { week: 9 })).pipe(mustSave),
      other.edit(Task.update(otherTask, { week: 8 })).pipe(mustSave),
    ],
    { concurrency: "unbounded" },
  );

  const [planWeeks, otherWeeks] = yield* Effect.all([plan.list(Task), other.list(Task)]);
  const planCount = calls.filter((each) => each === "plan:a").length;
  const otherCount = calls.filter((each) => each === "other:b").length;

  return `plan=${planCount} other=${otherCount} weeks=${planWeeks
    .map(({ week }) => week)
    .join("+")}/${otherWeeks.map(({ week }) => week).join("+")}`;
}).pipe(Effect.scoped);

document.title = await Effect.runPromise(
  page.pipe(
    Effect.provide(CanvasClient.browser({ url, getPass })),
    Effect.catch((error) => Effect.succeed(error instanceof Error ? error.message : String(error))),
  ),
);
