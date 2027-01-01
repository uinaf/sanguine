import { createElement } from "react";
import { createRoot } from "react-dom/client";

import { Editor, type Mark, Place } from "../src/editor.ts";
import { Frame } from "../src/editor/frame.ts";

const heard: Array<ReadonlyArray<Mark>> = [];

const defaultMarks = ["a", "b"].map((id, at) => ({
  id,
  writer: "ann",
  ink: JSON.stringify({ d: "M-100 0H100", x: 0, y: at * 100 - 50, width: 4, color: "white" }),
}));

document.body.style.margin = "0";

const main = document.createElement("main");

main.style.height = "100vh";

document.body.append(main);

const root = createRoot(main);
const saved: Array<number> = [];
const appDrags: Array<unknown> = [];

function showSession(session: number) {
  const save = () => {
    saved.push(session);
  };

  root.render(
    createElement(Frame, {
      session,
      marks: defaultMarks,
      save,
      saveAll: save,
      addAll: () => [],
      label: `Room ${session}`,
    }),
  );
}

Object.assign(window, {
  heard,
  appDrags,
  saved,
  defaultMarks,
  showSession,
  closeEditor: () => root.unmount(),
});

root.render(
  createElement(
    Editor,
    {
      ...(location.pathname === "/room" ? { room: { id: "one" }, report: () => {} } : null),
      defaultMarks,
      drag: (...now) => {
        appDrags.push(now);
      },
      onMarksChange: (marks) => {
        heard.push(marks);
      },
    },
    createElement(Place, { x: 200, y: 200 }, createElement("input")),
  ),
);
