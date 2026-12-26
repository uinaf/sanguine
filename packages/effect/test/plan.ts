import { Schema } from "effect";

import { defineCanvas, defineNode } from "../src/effect.ts";

export const Task = defineNode("task", {
  fields: {
    title: Schema.String,
    week: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 53 })),
  },
  defaults: { week: 1 },
  label: "title",
  size: { width: 180, height: 80 },
});

export const Plan = defineCanvas("plan", { nodes: [Task] });

export const Other = defineCanvas("other", { nodes: [Task] });
