import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

export const Stroke = defineNode("stroke", {
  fields: { ink: field.string() },
  size: { width: 1, height: 1 },
});

export const Drawing = defineCanvas("drawing", { nodes: [Stroke] });
