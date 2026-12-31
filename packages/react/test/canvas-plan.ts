import { Stroke } from "@sanguine.build/client/drawing";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

export const Card = defineNode("card", {
  fields: { title: field.string() },
  label: "title",
  size: { width: 160, height: 80 },
});

export const Board = defineCanvas("planning-board", { nodes: [Card, Stroke] });
