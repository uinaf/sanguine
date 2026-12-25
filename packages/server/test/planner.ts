import { setTimeout as sleep } from "node:timers/promises";

import { defineAgent } from "@sanguine.build/client/agent";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

const lastWeek = 52;

export const Task = defineNode("task", {
  fields: { title: field.string(), week: field.whole({ min: 1, max: lastWeek }) },
  label: "title",
  size: { width: 180, height: 80 },
});

export const Weeks = defineCanvas("weeks", { nodes: [Task] });

/** A script and no model. The pause lets a person edit beside it. */
export const newPlanner = (pauseMs: number) =>
  defineAgent(Weeks, {
    name: "Pretend planner",
    task: "Move every task one week later",
    run: async (canvas, stopped) => {
      let moved = 0;

      for (const { id } of canvas.list(Task)) {
        const task = canvas.get(Task, id);

        if (task !== undefined && task.week < lastWeek) {
          const { status } = await canvas.edit(Task.update(task, { week: task.week + 1 }));

          moved += status === "saved" ? 1 : 0;
          await sleep(pauseMs, undefined, { signal: stopped });
        }
      }

      return moved;
    },
  });

export const newMaker = (count: number) =>
  defineAgent(Weeks, {
    name: "Maker",
    task: "Make tasks",
    run: async (canvas) => {
      for (let at = 1; at <= count; at += 1) {
        await canvas.edit(Task.create({ title: `Task ${at}`, week: 1 }));
      }
    },
  });
