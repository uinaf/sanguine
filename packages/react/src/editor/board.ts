import {
  type Callbacks,
  type Color,
  type Item,
  type Mark,
  type Point,
  surface,
  type Tool,
} from "@sanguine.build/client/editor";

import { follow, toCanvas } from "./follow.ts";
import type { EditorView } from "./place.ts";

type Parts = Pick<
  Callbacks,
  "save" | "zoom" | "presence" | "drag" | "change" | "grab" | "letGo"
> & {
  readonly saveAll: NonNullable<Callbacks["saveAll"]>;
  readonly addAll: NonNullable<Callbacks["addAll"]>;
  readonly svg: SVGSVGElement;
  readonly layer: HTMLElement;
};

export type Board = EditorView & {
  /** Works until the function that it gives is called. Then it can begin again. */
  readonly begin: (parts: Parts) => () => void;
  readonly tool: (tool: Tool) => void;
  readonly color: (color: Color) => void;
  readonly render: (marks: ReadonlyArray<Mark>) => void;
  readonly items: (items: ReadonlyArray<Item>) => void;
  readonly drags: (places: ReadonlyMap<string, Point>) => void;
  readonly zoom: (factor: number) => void;
  readonly fit: () => void;
  readonly focus: () => void;
};

const inks = { white: "var(--sanguine-white-ink)", red: "var(--sanguine-red-ink)" };

/** The drawing of one editor. It remembers what to show while its elements are not on the page. */
export function newBoard(): Board {
  let open: { readonly svg: SVGSVGElement; readonly drawing: ReturnType<typeof surface> } | null =
    null;

  let tool: Tool = "select";
  let color: Color = "white";
  let marks: ReadonlyArray<Mark> = [];
  let items: ReadonlyArray<Item> = [];
  let places: ReadonlyMap<string, Point> = new Map();

  return {
    begin: ({ svg, layer, ...callbacks }) => {
      const drawing = surface(
        svg,
        { ...callbacks, select: () => {} },
        null,
        inks,
        layer.parentElement ?? undefined,
      );

      const stop = follow(svg, layer);

      open = { svg, drawing };
      drawing.tool(tool);
      drawing.color(color);
      drawing.render(marks);
      drawing.items(items);
      drawing.drags(places);
      drawing.fit();

      return () => {
        open = null;
        stop();
        drawing.dispose();
      };
    },
    tool: (next) => {
      tool = next;
      open?.drawing.tool(next);
    },
    color: (next) => {
      color = next;
      open?.drawing.color(next);
    },
    render: (next) => {
      marks = next;
      open?.drawing.render(next);
    },
    items: (next) => {
      items = next;
      open?.drawing.items(next);
    },
    drags: (next) => {
      places = next;
      open?.drawing.drags(next);
    },
    zoom: (factor) => open?.drawing.zoom(factor),
    fit: () => open?.drawing.fit(),
    focus: () => open?.svg.focus({ preventScroll: true }),
    toCanvas: (client) => {
      if (open === null) {
        throw new Error("The editor is not on the page yet.");
      }

      return toCanvas(open.svg, client);
    },
  };
}
