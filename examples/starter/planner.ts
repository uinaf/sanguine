import { setTimeout as sleep } from "node:timers/promises";

import { defineAgent } from "@sanguine.build/client/agent";

import { lastWeek, Plan, Task } from "./plan.ts";

/** A script and no model. It reads each task again before its edit, because you can edit too. */
export const planner = defineAgent(Plan, {
  name: "Pretend planner",
  task: "Move every task one week later",
  run: async (canvas, stopped) => {
    const inOrder = canvas.list(Task).toSorted((one, other) => one.y - other.y || one.x - other.x);
    let moved = 0;

    for (const { id } of inOrder) {
      const task = canvas.get(Task, id);

      if (task !== undefined && task.week < lastWeek) {
        const answer = await canvas.edit(Task.update(task, { week: task.week + 1 }));

        moved += answer.status === "saved" ? 1 : 0;
        await sleep(300, undefined, { signal: stopped });
      }
    }

    return `${moved} tasks moved`;
  },
});
