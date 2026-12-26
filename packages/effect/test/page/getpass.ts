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
const arrived: Array<string> = [];
const firstEnds = new Map<string, number>();

const NativeWebSocket = WebSocket;
let sockets = 0;

class CountedWebSocket extends NativeWebSocket {
  constructor(url: string | URL, protocols?: string | Array<string>) {
    super(url, protocols);
    sockets += 1;
  }
}

window.WebSocket = CountedWebSocket;

const getPass = async (name: string, id: string) => {
  const key = `${name}:${id}`;

  calls.push(key);

  const response = await fetch(
    `/pass?name=${encodeURIComponent(name)}&id=${encodeURIComponent(id)}`,
  );

  if (response.status === 403) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`no pass: ${response.status}`);
  }

  const end = Number(response.headers.get("x-pass-end"));

  if (!Number.isFinite(end)) {
    throw new Error("the pass has no end");
  }

  const pass = await response.text();

  if (!firstEnds.has(key)) {
    firstEnds.set(key, end);
  }

  arrived.push(key);

  return pass;
};

const url = (name: string) => `${server}/sanguine/canvas/${encodeURIComponent(name)}`;

const countOf = (all: ReadonlyArray<string>, key: string) =>
  all.filter((each) => each === key).length;

const until = (ready: () => boolean, what: string) =>
  Effect.promise(async () => {
    const started = Date.now();

    while (!ready()) {
      if (Date.now() - started > 12_000) {
        throw new Error(`no ${what}: ${calls.join(", ")}`);
      }

      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
    }
  });

const waitForRenewal = until(
  () => countOf(arrived, "plan:a") >= 2 && countOf(arrived, "other:b") >= 2,
  "renewal",
);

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
  yield* until(() => {
    const planEnd = firstEnds.get("plan:a");
    const otherEnd = firstEnds.get("other:b");

    return (
      planEnd !== undefined &&
      otherEnd !== undefined &&
      Date.now() > planEnd &&
      Date.now() > otherEnd
    );
  }, "end of the old pass");
  yield* Effect.all(
    [
      plan.edit(Task.update(planTask, { week: 9 })).pipe(mustSave),
      other.edit(Task.update(otherTask, { week: 8 })).pipe(mustSave),
    ],
    { concurrency: "unbounded" },
  );

  const [planWeeks, otherWeeks] = yield* Effect.all([plan.list(Task), other.list(Task)]);

  return `sockets=${sockets} asked=${countOf(calls, "plan:a")}/${countOf(calls, "other:b")} got=${countOf(arrived, "plan:a")}/${countOf(arrived, "other:b")} weeks=${planWeeks
    .map(({ week }) => week)
    .join("+")}/${otherWeeks.map(({ week }) => week).join("+")}`;
}).pipe(Effect.scoped);

document.title = await Effect.runPromise(
  page.pipe(
    Effect.provide(CanvasClient.browser({ url, getPass })),
    Effect.catch((error) => Effect.succeed(error instanceof Error ? error.message : String(error))),
  ),
);
