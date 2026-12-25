import { setTimeout as sleep } from "node:timers/promises";

import { defineAgent } from "@sanguine.build/client/agent";
import type { OpenCanvas } from "@sanguine.build/client/canvas";

import { lastWeek, Plan, Task } from "./plan.ts";

const pauseMs = 60;

async function moveAll(canvas: OpenCanvas<typeof Plan>): Promise<void> {
  const inOrder = canvas.list(Task).toSorted((one, other) => one.y - other.y || one.x - other.x);

  for (const { id } of inOrder) {
    const task = canvas.get(Task, id);

    if (task !== undefined && task.week < lastWeek) {
      await canvas.edit(Task.update(task, { week: task.week + 1 }));
      await sleep(pauseMs);
    }
  }
}

/**
 * A script and no model. It reads each task again before its edit, because a person can edit too. After
 * a stop or an undo its next edit fails, and it says so.
 */
export const planner = defineAgent(Plan, {
  name: "Planner",
  task: "Move every task one week later",
  run: async (canvas) => {
    try {
      await moveAll(canvas);
    } catch (error) {
      console.log(`Planner could not go on: ${String(error)}`);
    }
  },
});
