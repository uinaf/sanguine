import { setTimeout as sleep } from "node:timers/promises";

import { defineAgent } from "@sanguine.build/client/agent";
import type { OpenCanvas } from "@sanguine.build/client/canvas";

import { type LeftOut, tellLeftOut } from "./leftOut.ts";
import { lastWeek, Plan, Task } from "./plan.ts";

const pauseMs = 60;

async function moveAll(canvas: OpenCanvas<typeof Plan>): Promise<string | undefined> {
  const inOrder = canvas.list(Task).toSorted((one, other) => one.y - other.y || one.x - other.x);

  const leftOut: Array<LeftOut> = [];

  for (const { id } of inOrder) {
    const task = canvas.get(Task, id);

    if (task !== undefined && task.week < lastWeek) {
      const answer = await canvas.edit(Task.update(task, { week: task.week + 1 }));

      if (answer.status === "refused") {
        leftOut.push({ title: task.title, code: answer.code, message: answer.message });
      }

      await sleep(pauseMs);
    }
  }

  return tellLeftOut(leftOut);
}

/**
 * A script and no model. It reads each task again before its edit, because a person can edit too. It
 * does not try a refused edit again: somebody has just decided about that card. After a stop or an undo
 * its next edit fails, and it says so.
 */
export const planner = defineAgent(Plan, {
  name: "Planner",
  task: "Move every task one week later",
  run: async (canvas) => {
    try {
      return await moveAll(canvas);
    } catch (error) {
      console.log(`Planner could not go on: ${String(error)}`);

      return undefined;
    }
  },
});
