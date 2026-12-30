import { createElement } from "react";
import { createRoot } from "react-dom/client";

import { Editor, type Mark } from "../src/editor.ts";

const heard: Array<ReadonlyArray<Mark>> = [];

const defaultMarks = ["a", "b"].map((id, at) => ({
  id,
  writer: "ann",
  ink: JSON.stringify({ d: "M-100 0H100", x: 0, y: at * 100 - 50, width: 4, color: "white" }),
}));

Object.assign(window, { heard });

document.body.style.margin = "0";

const main = document.createElement("main");

main.style.height = "100vh";

document.body.append(main);

createRoot(main).render(
  createElement(Editor, {
    defaultMarks,
    onMarksChange: (marks) => {
      heard.push(marks);
    },
  }),
);
