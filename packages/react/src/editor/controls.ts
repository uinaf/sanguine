import type { Color, Tool } from "@sanguine.build/client/editor";
import { createElement, type ReactNode } from "react";

const drawn: Record<Tool, { readonly name: string; readonly d: string }> = {
  select: { name: "Select", d: "M5 3l15 10-7 1-4 7z" },
  pen: { name: "Pen", d: "M4 20l1-5L17 3l4 4L9 19z M14 6l4 4" },
  arrow: { name: "Arrow", d: "M4 20L20 4M9 4h11v11" },
  box: { name: "Rectangle", d: "M4 5h16v14H4z" },
  ellipse: { name: "Ellipse", d: "M3 12a9 8 0 1 0 18 0a9 8 0 1 0-18 0" },
  eraser: { name: "Eraser", d: "M10 20H7l-5-5L14 3l7 7-11 10h11M7 10l7 6" },
  hand: {
    name: "Hand",
    d: "M6 13V6a1.5 1.5 0 0 1 3 0v5V4a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v8q0 6-6 6h-1q-3 0-5-3l-4-5q0-3 4 0z",
  },
};

export const everyTool: ReadonlyArray<Tool> = [
  "select",
  "pen",
  "arrow",
  "box",
  "ellipse",
  "eraser",
  "hand",
];

const colors: ReadonlyArray<Color> = ["white", "red"];

const icon = (d: string): ReactNode =>
  createElement("svg", { viewBox: "0 0 24 24", "aria-hidden": true }, createElement("path", { d }));

type ToolBarProps = {
  readonly tools: ReadonlyArray<Tool>;
  readonly tool: Tool;
  readonly color: Color;
  readonly isOff: boolean;
  readonly onTool: (tool: Tool) => void;
  readonly onColor: (color: Color) => void;
};

export const ToolBar = (props: ToolBarProps): ReactNode =>
  createElement(
    "div",
    { className: "sanguine-tools", role: "group", "aria-label": "Drawing tools" },
    props.tools.map((tool) =>
      createElement(
        "button",
        {
          ...{ key: tool, type: "button", title: drawn[tool].name, disabled: props.isOff },
          ...{ "aria-label": drawn[tool].name, "aria-pressed": tool === props.tool },
          onClick: () => {
            props.onTool(tool);
          },
        },
        icon(drawn[tool].d),
      ),
    ),
    colors.map((color) =>
      createElement("button", {
        ...{ key: color, type: "button", title: `Ink: ${color}`, disabled: props.isOff },
        ...{ "aria-label": `Ink: ${color}`, "aria-pressed": color === props.color },
        ...{ className: "sanguine-ink", "data-color": color },
        onClick: () => {
          props.onColor(color);
        },
      }),
    ),
  );

export type History = {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undo: () => void;
  readonly redo: () => void;
};

type ViewBarProps = {
  readonly history: History | undefined;
  readonly percent: number;
  readonly onZoom: (factor: number) => void;
  readonly onFit: () => void;
  readonly children?: ReactNode;
};

const action = (name: string, content: ReactNode, onClick: () => void, disabled = false) =>
  createElement(
    "button",
    { type: "button", title: name, "aria-label": name, disabled, onClick },
    content,
  );

export function ViewBar({ history, percent, onZoom, onFit, children }: ViewBarProps): ReactNode {
  return createElement(
    "div",
    { className: "sanguine-view", role: "group", "aria-label": "History and zoom" },
    history &&
      action("Undo", icon("M9 5L4 10l5 5M4 10h10a6 6 0 0 1 6 6v3"), history.undo, !history.canUndo),
    history &&
      action(
        "Redo",
        icon("M15 5l5 5-5 5M20 10H10a6 6 0 0 0-6 6v3"),
        history.redo,
        !history.canRedo,
      ),
    action("Zoom out", icon("M5 12h14"), () => {
      onZoom(1 / 1.25);
    }),
    action(`Fit the drawing, now ${percent}%`, `${percent}%`, onFit),
    action("Zoom in", icon("M5 12h14M12 5v14"), () => {
      onZoom(1.25);
    }),
    children,
  );
}
