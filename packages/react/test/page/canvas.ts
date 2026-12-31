import type { NodeProps } from "@sanguine.build/react";
import { useCanvas, useHold, useSaveState } from "@sanguine.build/react";
import { createElement } from "react";
import { createRoot } from "react-dom/client";

import { Board, Card } from "../canvas-plan.ts";
import { Editor, type EditorViews } from "../../src/editor.ts";

function CardView({ node }: NodeProps<typeof Card>) {
  const hand = useHold(node);

  return createElement(
    "article",
    { style: { width: "100%", height: "100%", background: "#222", color: "#fff" } },
    createElement("input", {
      "aria-label": `Title of ${node.title}`,
      value: node.title,
      readOnly: true,
      onFocus: hand.take,
      onBlur: hand.letGo,
    }),
  );
}

function AddCard() {
  const plan = useCanvas(Board);
  const state = useSaveState();

  return createElement(
    "button",
    {
      type: "button",
      disabled: state.state !== "saved",
      onClick: () => {
        void plan.edit(Card.create({ title: "Card one" }, { x: 50, y: -100 }));
      },
    },
    "Add card",
  );
}

const views: EditorViews<typeof Board> = { card: CardView };

document.body.style.margin = "0";

const main = document.createElement("main");

main.style.height = "100vh";

document.body.append(main);

createRoot(main).render(
  createElement(Editor, {
    canvas: Board,
    views,
    room: { id: "plan" },
    controls: createElement(AddCard),
    report: (problem) => {
      reportError(problem);
    },
  }),
);
