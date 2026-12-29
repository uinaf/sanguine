import type { Point } from "@sanguine.build/client/editor";
import { createContext, createElement, type ReactNode, use } from "react";

export type EditorView = {
  /** Turns a place in the window, as `clientX` and `clientY` give it, into one on the canvas. */
  readonly toCanvas: (client: Point) => Point;
};

export const AroundEditor = createContext<EditorView | null>(null);

/** For components inside an `<Editor>`. */
export function useEditor(): EditorView {
  const view = use(AroundEditor);

  if (view === null) {
    throw new Error("This component needs an <Editor> around it.");
  }

  return view;
}

export type PlaceProps = Point & { readonly children?: ReactNode };

/** Puts its children at a point of the canvas. They move and zoom with the drawing. */
export const Place = ({ x, y, children }: PlaceProps): ReactNode =>
  createElement("div", { className: "sanguine-place", style: { left: x, top: y } }, children);
