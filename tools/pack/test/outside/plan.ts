import { defineCanvas, defineNode, field, type NodeOf } from "@sanguine.build/core/define";

export const Task = defineNode("task", {
  fields: { title: field.string(), week: field.whole({ min: 1, max: 52 }) },
  label: "title",
  size: { width: 180, height: 80 },
});

export const Plan = defineCanvas("plan", { nodes: [Task] });

/** An action of this app: it takes what is there, and returns the changes. */
export const moveLater = (tasks: ReadonlyArray<NodeOf<typeof Task>>) =>
  tasks.map((task) => Task.update(task, { week: task.week + 1 }));
