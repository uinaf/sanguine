import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

export const firstWeek = 10;
export const lastWeek = 52;

export const Task = defineNode("task", {
  fields: { title: field.string(), week: field.whole({ min: firstWeek, max: lastWeek }) },
  label: "title",
  size: { width: 194, height: 80 },
});

export const Plan = defineCanvas("street-party", { nodes: [Task] });
