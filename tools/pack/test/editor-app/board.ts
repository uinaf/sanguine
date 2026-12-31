import { Stroke } from "@sanguine.build/client/drawing";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

export const Card = defineNode("card", {
  fields: { title: field.string() },
  label: "title",
  size: { width: 220, height: 96 },
});

export const Board = defineCanvas("board", { nodes: [Card, Stroke] });
