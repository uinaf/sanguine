import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";

export const inks = ["Pine", "Iris", "Clay"] as const;
export const faces = ["Serif", "Sans"] as const;
export const variants = ["Filled", "Outline", "Plain"] as const;

export const Banner = defineNode("banner", {
  fields: { title: field.string(), ink: field.oneOf(...inks), face: field.oneOf(...faces) },
  label: "title",
  size: { width: 560, height: 240 },
});

export const Show = defineNode("show", {
  fields: { title: field.string(), variant: field.oneOf(...variants) },
  label: "title",
  size: { width: 520, height: 96 },
});

export const Festival = defineCanvas("festival", { nodes: [Banner, Show] });

export const firstPage = () => [
  Banner.create({ title: "Low Tide", ink: "Pine", face: "Serif" }),
  Show.create({ title: "Glass Lake", variant: "Filled" }, { x: 20, y: 240 }),
  Show.create({ title: "Dune Choir", variant: "Filled" }, { x: 20, y: 348 }),
];
