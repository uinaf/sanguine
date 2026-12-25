import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

export const lastWeek = 52;

export const Task = defineNode("task", {
  fields: { title: field.string(), week: field.whole({ min: 1, max: lastWeek }) },
  label: "title",
  size: { width: 220, height: 96 },
});

export const Plan = defineCanvas("plan", { nodes: [Task] });
