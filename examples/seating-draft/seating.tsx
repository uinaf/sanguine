import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";
import { type NodeProps, useNodes } from "@sanguine.build/react";

export const Table = defineNode("table", {
  fields: { name: field.string(), seats: field.whole({ min: 1, max: 24 }) },
  label: "name",
  size: { width: 120, height: 120 },
});

export const Guest = defineNode("guest", {
  fields: { name: field.string(), table: field.string() },
  label: "name",
  size: { width: 96, height: 32 },
});

export const Seating = defineCanvas("seating-plan", { nodes: [Table, Guest] });

/** The round look is the view's; the editor's frame and hit box stay the 120 by 120 square. */
export const TableView = ({ node }: NodeProps<typeof Table>) => (
  <div data-round="true" role="group" aria-label={`Table ${node.name}, ${node.seats} seats`}>
    <span>{node.name}</span>
    <span>{node.seats} seats</span>
  </div>
);

export const GuestView = ({ node }: NodeProps<typeof Guest>) => (
  <p aria-label={`${node.name}, table ${node.table}`}>{node.name}</p>
);

/** Beside the canvas. It cannot read or change the editor's selection today. */
export function GuestList() {
  const guests = useNodes(Guest);

  return (
    <ul aria-label="Guests">
      {guests.map((guest) => (
        <li key={guest.id}>{guest.name}</li>
      ))}
    </ul>
  );
}
