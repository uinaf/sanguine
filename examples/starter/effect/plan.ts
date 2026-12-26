import { defineCanvas, defineNode } from "@sanguine.build/effect";
import { Schema } from "effect";

export const lastWeek = 52;

export const Task = defineNode("task", {
  fields: {
    title: Schema.String,
    week: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: lastWeek })),
  },
  label: "title",
  size: { width: 220, height: 96 },
});

export const Plan = defineCanvas("plan", { nodes: [Task] });
