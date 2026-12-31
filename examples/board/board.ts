import { Stroke } from "@sanguine.build/client/drawing";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

export const cardWidth = 220;
export const cardHeight = 96;

export const Card = defineNode("card", {
  fields: { title: field.string() },
  label: "title",
  size: { width: cardWidth, height: cardHeight },
});

export const Board = defineCanvas("board", { nodes: [Card, Stroke] });
