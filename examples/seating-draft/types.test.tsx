import { Stroke, Drawing } from "@sanguine.build/client/drawing";
import { defineCanvas } from "@sanguine.build/core/define";
import type { NodeProps } from "@sanguine.build/react";

import { Editor, type EditorProps } from "./editor-props.ts";
import { Board, Card, CardView } from "./planning.tsx";
import { GuestView, Seating, TableView } from "./seating.tsx";

export const board = <Editor canvas={Board} views={{ card: CardView }} room={{ id: "plan" }} />;

export const seating = (
  <Editor
    canvas={Seating}
    views={{ table: TableView, guest: GuestView }}
    room={{ id: "seating" }}
  />
);

export const props: EditorProps<typeof Seating> = {
  canvas: Seating,
  views: { table: TableView, guest: GuestView },
};

export const InkedBoard = defineCanvas("inked-board", { nodes: [Card, Stroke] });

export const inked = (
  <Editor canvas={InkedBoard} views={{ card: CardView }} room={{ id: "inked" }} />
);

export const drawingOnly = <Editor canvas={Drawing} views={{}} room={{ id: "drawing" }} />;

// @ts-expect-error a canvas needs a view for every type of node, and this one has no guest view
export const missingView = <Editor canvas={Seating} views={{ table: TableView }} />;

// @ts-expect-error a view for a type of node that the canvas does not have
export const unknownView = <Editor canvas={Board} views={{ card: CardView, guest: GuestView }} />;

export const wrongFieldView = ({ node }: NodeProps<typeof Card>) => (
  // @ts-expect-error a card has no seats
  <span>{node.seats}</span>
);

export const wrongNodeView: EditorProps<typeof Seating> = {
  canvas: Seating,
  views: {
    // @ts-expect-error a guest view cannot show a table node
    table: GuestView,
    guest: GuestView,
  },
};

export const strokeView: EditorProps<typeof InkedBoard> = {
  canvas: InkedBoard,
  views: {
    card: CardView,
    // @ts-expect-error the editor paints Stroke itself, so a stroke view is not allowed
    stroke: CardView,
  },
};
