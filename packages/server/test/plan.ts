import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

const Task = defineNode("task", {
  fields: { title: field.string() },
  label: "title",
  size: { width: 180, height: 80 },
});

export const Plan = defineCanvas("plan", { nodes: [Task] });
export const Odd = defineCanvas("a plan/2", { nodes: [Task] });
