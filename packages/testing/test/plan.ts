import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

export const Task = defineNode("task", {
  fields: { title: field.string() },
  label: "title",
  size: { width: 180, height: 80 },
});

export const Plan = defineCanvas("plan", { nodes: [Task] });
