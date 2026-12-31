import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";

import { Editor, type Mark, Place } from "../../src/editor.ts";

declare global {
  interface Window {
    cardRenders: number;
    removed: Array<string>;
  }
}

const many = location.pathname === "/many";
const width = 160;
const height = 80;

type Card = { id: string; title: string; x: number; y: number };

const strokes: ReadonlyArray<Mark> = many
  ? Array.from({ length: 200 }, (_, i) => ({
      id: `stroke-${i}`,
      writer: "you",
      ink: JSON.stringify({
        d: `M${-450 + (i % 20) * 10} ${-250 + Math.floor(i / 20) * 20}l6 4`,
        x: 0,
        y: 0,
        width: 4,
        color: "white",
      }),
    }))
  : [
      {
        id: "stroke-a",
        writer: "you",
        ink: JSON.stringify({ d: "M-200 -100H-100", x: 0, y: 0, width: 4, color: "white" }),
      },
      {
        id: "stroke-b",
        writer: "you",
        ink: JSON.stringify({ d: "M-200 -50H-100", x: 0, y: 0, width: 4, color: "white" }),
      },
    ];

const initialCards: ReadonlyArray<Card> = many
  ? Array.from({ length: 200 }, (_, i) => ({
      id: `card-${i}`,
      title: `Card ${i}`,
      x: i === 0 ? 0 : 200 + (i % 20) * 180,
      y: i === 0 ? 0 : -250 + Math.floor(i / 20) * 100,
    }))
  : [{ id: "card-1", title: "Card one", x: 50, y: -100 }];

function noteRender() {
  window.cardRenders += 1;
}

function CardView({ card }: { readonly card: Card }) {
  noteRender();
  const [title, setTitle] = useState(card.title);

  return createElement(
    "div",
    {
      "data-item": card.id,
      className: "card",
      tabIndex: 0,
      style: { width: `${width}px`, height: `${height}px` },
    },
    createElement("input", {
      "aria-label": "Title",
      value: title,
      onChange: ({ currentTarget }) => {
        setTitle(currentTarget.value);
      },
    }),
  );
}

function App() {
  const [cards, setCards] = useState(initialCards);

  const move = (id: string, at: { x: number; y: number }) => {
    setCards((all) => all.map((card) => (card.id === id ? { ...card, x: at.x, y: at.y } : card)));
  };

  const remove = (id: string) => {
    window.removed.push(id);
    setCards((all) => all.filter((card) => card.id !== id));
  };

  const items = cards.map((card) => ({
    id: card.id,
    box: { x: card.x, y: card.y, width, height },
    move: (at: { x: number; y: number }) => {
      move(card.id, at);
    },
    remove: () => {
      remove(card.id);
    },
  }));

  return createElement(
    Editor,
    { defaultMarks: strokes, items },
    cards.map((card) =>
      createElement(
        Place,
        { key: card.id, x: card.x, y: card.y },
        createElement(CardView, { card }),
      ),
    ),
  );
}

window.cardRenders = 0;

window.removed = [];

document.body.style.margin = "0";

const main = document.createElement("main");

main.style.height = "100vh";

document.body.append(main);

createRoot(main).render(createElement(App));
