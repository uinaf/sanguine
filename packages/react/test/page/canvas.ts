import type { NodeProps } from "@sanguine.build/react";
import { useCanvas, useHold, useSaveState } from "@sanguine.build/react";
import { Stroke } from "@sanguine.build/client/drawing";
import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";

import { defineCanvas } from "@sanguine.build/core/define";

import { Board, Card } from "../canvas-plan.ts";
import { Editor, type EditorViews } from "../../src/editor.ts";

declare global {
  interface Window {
    reported: Array<string>;
    refuseMove: boolean;
    dragEvents: Array<[ReadonlyArray<string>, { x: number; y: number } | null]>;
  }
}

const MovingCard: typeof Card = {
  ...Card,
  move: (node, to) => {
    if (!window.refuseMove) {
      return Card.move(node, to);
    }

    return "x" in to
      ? Card.move(node, { ...to, x: 1e20 })
      : Card.move(node, { x: 1e20, y: node.y });
  },
};

const PageBoard = defineCanvas(Board.name, { nodes: [MovingCard, Stroke] });

function CardView({ node }: NodeProps<typeof Card>) {
  const hand = useHold(node);
  const [title, setTitle] = useState(node.title);

  return createElement(
    "article",
    {
      className: "card",
      style: { width: "100%", height: "100%", background: "#222", color: "#fff" },
    },
    createElement("input", {
      "aria-label": `Title of ${node.title}`,
      value: title,
      onChange: ({ currentTarget }) => {
        setTitle(currentTarget.value);
      },
      onFocus: hand.take,
      onBlur: hand.letGo,
    }),
  );
}

function stroke(ink: string) {
  return Stroke.create({ ink });
}

function Controls() {
  const plan = useCanvas(PageBoard);
  const state = useSaveState();
  const disabled = state.state !== "saved";

  const add = async (title: string, at: Parameters<typeof Card.create>[1]) => {
    const answer = await plan.edit(Card.create({ title }, at));

    return answer.status === "saved" ? answer.nodes[0] : undefined;
  };

  const family = (deep: boolean) => {
    void (async () => {
      const table = await add("Table", { x: 50, y: -100 });

      if (table === undefined) {
        return;
      }

      const guest = await add("Guest", { parent: table.id, x: 60, y: -110 });

      if (guest === undefined || !deep) {
        return;
      }

      await add("Deep", { parent: guest.id, x: 70, y: -120 });
    })();
  };

  return createElement(
    "div",
    null,
    createElement(
      "button",
      {
        type: "button",
        disabled,
        onClick: () => {
          void plan.edit(Card.create({ title: "Card one" }, { x: 50, y: -100 }));
        },
      },
      "Add card",
    ),
    createElement(
      "button",
      {
        type: "button",
        disabled,
        onClick: () => {
          family(true);
        },
      },
      "Seed family",
    ),
    createElement(
      "button",
      {
        type: "button",
        disabled,
        onClick: () => {
          family(false);
        },
      },
      "Seed pair",
    ),
    createElement(
      "button",
      {
        type: "button",
        disabled,
        onClick: () => {
          void plan.edit([
            Card.create({ title: "Card one" }, { x: 50, y: -100 }),
            stroke(JSON.stringify({ d: "M-200 -100H-100", x: 0, y: 0, width: 4, color: "white" })),
            stroke(JSON.stringify({ d: "M-200 -50H-100", x: 0, y: 0, width: 4, color: "white" })),
          ]);
        },
      },
      "Seed",
    ),
    createElement(
      "button",
      {
        type: "button",
        disabled,
        onClick: () => {
          void plan.edit([
            Card.create({ title: "Card one" }, { x: 50, y: -100 }),
            ...Array.from({ length: 100 }, () =>
              stroke(
                JSON.stringify({ d: "M-200 -100H-100", x: 0, y: 0, width: 4, color: "white" }),
              ),
            ),
          ]);
        },
      },
      "Seed many",
    ),
    createElement(
      "button",
      {
        type: "button",
        disabled,
        onClick: () => {
          const ink = { d: "M-200 -100H-100V-20H-200Z", x: 0, y: 0, width: 4, color: "white" };

          void plan.edit([
            Card.create({ title: "Card one" }, { x: 50, y: -100 }),
            stroke(JSON.stringify(ink)),
          ]);
        },
      },
      "Seed box",
    ),
  );
}

const views: EditorViews<typeof PageBoard> = { card: CardView };

document.head.append(
  Object.assign(document.createElement("style"), {
    textContent: `
      .card { box-sizing: border-box; padding: 8px; border: 1px solid #555; background: #1c1c1c; color: #fff; font: 14px system-ui; }
      .card input { box-sizing: border-box; width: 100%; }
      .card input:focus-visible { outline: 2px solid #4cf; outline-offset: 2px; }
    `,
  }),
);

document.body.style.margin = "0";

window.reported = [];

window.refuseMove = false;

window.dragEvents = [];

const main = document.createElement("main");

main.style.height = "100vh";

document.body.append(main);

createRoot(main).render(
  createElement(Editor, {
    canvas: PageBoard,
    views,
    room: { id: "plan" },
    controls: createElement(Controls),
    drag: (ids, by) => {
      window.dragEvents.push([ids, by]);
    },
    report: (problem) => {
      window.reported.push(problem.message);
    },
  }),
);
