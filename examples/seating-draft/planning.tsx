import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";
import type { NodeProps } from "@sanguine.build/react";

export const Card = defineNode("card", {
  fields: { title: field.string(), text: field.string() },
  label: "title",
  size: { width: 240, height: 140 },
});

export const Board = defineCanvas("planning-board", { nodes: [Card] });

/** A rectangle, which is the only shape a node's frame and hit box can have today. */
export const CardView = ({ node }: NodeProps<typeof Card>) => (
  <article aria-label={node.title}>
    <input aria-label={`Title of ${node.title}`} defaultValue={node.title} readOnly />
    <textarea aria-label={`Text of ${node.title}`} defaultValue={node.text} readOnly />
  </article>
);
