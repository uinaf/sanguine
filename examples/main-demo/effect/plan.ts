import { defineCanvas, defineNode } from "@sanguine.build/effect";
import { Schema } from "effect";

export const firstWeek = 10;
export const lastWeek = 52;

export const Task = defineNode("task", {
  fields: {
    title: Schema.String,
    week: Schema.Int.check(Schema.isBetween({ minimum: firstWeek, maximum: lastWeek })),
  },
  label: "title",
  size: { width: 194, height: 80 },
});

export const Plan = defineCanvas("street-party", { nodes: [Task] });
