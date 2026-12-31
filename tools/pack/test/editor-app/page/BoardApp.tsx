import { type NodeProps, useCanvas, useNodes } from "@sanguine.build/react";
import { Editor } from "@sanguine.build/react/editor";

import { Board, Card } from "../board.ts";

function CardView({ node }: NodeProps<typeof Card>) {
  return (
    <article className="card" aria-label={node.title}>
      <p>{node.title}</p>
    </article>
  );
}

function Controls() {
  const board = useCanvas(Board);
  const cards = useNodes(Card);

  return (
    <button
      type="button"
      onClick={() => {
        void board.edit(Card.create({ title: `Card ${cards.length + 1}` }, { x: 0, y: 0 }));
      }}
    >
      Add card
    </button>
  );
}

export function BoardApp() {
  return (
    <div style={{ height: "100vh" }}>
      <Editor
        canvas={Board}
        views={{ card: CardView }}
        room={{ id: "plan" }}
        label="Board"
        controls={<Controls />}
      />
    </div>
  );
}
