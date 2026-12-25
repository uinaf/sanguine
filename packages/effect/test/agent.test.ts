import { Context, Data, Effect } from "effect";
import { expect, test } from "vite-plus/test";

import { openOn } from "../../client/src/inside.ts";
import { newWires } from "../../client/test/harness.ts";
import { task } from "../../client/test/plan.ts";
import { toPromiseAgent } from "../src/agent.ts";
import { defineAgent } from "../src/effect.ts";
import { arrives, type Changes, greet, Plan, saves, sent, Task } from "./live.ts";

class Step extends Context.Service<Step, { readonly weeks: number }>()("Step") {}

class NoTasks extends Data.TaggedError("NoTasks")<{ readonly message: string }> {}

const ends: Array<string> = [];

const planner = defineAgent(Plan, {
  name: "Planner",
  task: "Move every task later",
  run: Effect.fn(
    function* (plan) {
      const { weeks } = yield* Step;
      const tasks = yield* plan.list(Task);

      if (tasks.length === 0) {
        return yield* new NoTasks({ message: "The plan is empty." });
      }

      return yield* Effect.forEach(tasks, (each) =>
        plan.edit(Task.update(each, { week: each.week + weeks })),
      );
    },
    Effect.onExit(({ _tag }) => Effect.sync(() => ends.push(_tag))),
    Effect.onInterrupt(() => Effect.sync(() => ends.push("interrupted"))),
  ),
});

async function start(...changes: Changes) {
  const wires = newWires();
  await using stack = new AsyncDisposableStack();
  const canvas = stack.use(await openOn(Plan, "plan", wires.tab));
  const server = await wires.line(0);
  const stopped = new AbortController();

  greet(server, changes);
  await canvas.loaded;

  const agent = await Effect.runPromise(
    toPromiseAgent(planner).pipe(Effect.provideService(Step, { weeks: 2 })),
  );

  const kept = stack.move();

  return {
    agent,
    server,
    stopped,
    run: agent.run(canvas, stopped.signal),
    close: () => kept.disposeAsync(),
  };
}

test("an agent works with its services, and gives back what it returns", async () => {
  const { agent, server, run, close } = await start(task("one", { week: 4 }), task("two"));

  expect(agent).toMatchObject({ canvas: Plan, name: "Planner", task: "Move every task later" });

  for (const number of [1, 2]) {
    await arrives(server, number);
    saves(server, number);
  }

  expect(await run).toMatchObject([
    { status: "saved", nodes: [{ week: 6 }] },
    { status: "saved", nodes: [{ week: 3 }] },
  ]);
  await close();
});

test("an agent that is stopped is interrupted, and does nothing more", async () => {
  const { server, run, stopped, close } = await start(task("one"), task("two"));

  ends.length = 0;
  await arrives(server, 1);
  stopped.abort();
  await expect(run).rejects.toThrow("interrupted");
  expect(ends).toContain("interrupted");
  saves(server, 1);
  await close();
  expect(sent(server)).toBe(1);
});

test("an agent that fails says its own reason", async () => {
  const { run, close } = await start();

  await expect(run).rejects.toMatchObject({ _tag: "NoTasks", message: "The plan is empty." });
  await close();
});
