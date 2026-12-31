import { defineAgent } from "@sanguine.build/client/agent";
import { startLocalServer } from "@sanguine.build/server";

import { Plan, Task } from "./plan.ts";

const waitForStop = (stopped: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (stopped.aborted) {
      resolve();
    } else {
      stopped.addEventListener("abort", () => resolve());
    }
  });

const writer = defineAgent(Plan, {
  name: "Writer",
  task: "Add a mark to the title",
  run: async (plan, stopped) => {
    for (const task of plan.list(Task)) {
      await plan.edit(Task.update(task, { title: `${task.title}!` }));
    }

    await waitForStop(stopped);
  },
});

const sleeper = defineAgent(Plan, {
  name: "Sleeper",
  task: "Wait for a Ctrl+C",
  run: (_, stopped) => waitForStop(stopped),
});

await startLocalServer({
  canvases: [Plan],
  agents: [sleeper, writer],
  people: process.env["ONLY"]
    ? [{ name: process.env["ONLY"] }]
    : [{ name: "Ada" }, { name: "Ben" }],
  port: Number(process.env["PORT"]),
});
