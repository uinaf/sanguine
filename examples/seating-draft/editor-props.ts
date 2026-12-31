import type { Stroke } from "@sanguine.build/client/drawing";
import type { AnyCanvas, NodesIn } from "@sanguine.build/core/define";
import type { NodeProps } from "@sanguine.build/react";
import type { Room, Tool } from "@sanguine.build/react/editor";
import type { ComponentType, CSSProperties, ReactNode } from "react";

/**
 * One view for each type of node, except `Stroke`. The editor paints `Stroke` itself, so an app
 * that puts ink and its own types in one canvas gives no view for it.
 */
export type EditorViews<C extends AnyCanvas> = {
  readonly [N in NodesIn<C> as N extends typeof Stroke ? never : N["name"]]: ComponentType<
    NodeProps<N>
  >;
};

/**
 * The proposed props of the editor for an app's own canvas.
 *
 * Removed from today's `EditorProps`: `defaultMarks` and `onMarksChange`. They belong to a drawing
 * with no canvas, and the app's canvas now holds its own ink. `room` stays optional in the type;
 * without a room the app canvas has no local store yet.
 */
export type EditorProps<C extends AnyCanvas> = {
  /** The canvas to open, with its node types. Define it outside a component. */
  readonly canvas: C;
  /** The component for each type of node, except `Stroke`. */
  readonly views: EditorViews<C>;
  /** Draws together with everybody in this room. */
  readonly room?: Room | undefined;
  /** The drawing tools in the bar, in this order. */
  readonly tools?: ReadonlyArray<Tool>;
  /** Without it, the first of `tools`. */
  readonly defaultTool?: Tool;
  /** Your own controls. They stand after the zoom. */
  readonly controls?: ReactNode;
  /** Your own content on the canvas. Give each part a `<Place>`. */
  readonly children?: ReactNode;
  /** What a screen reader calls the drawing. */
  readonly label?: string;
  readonly className?: string;
  readonly style?: CSSProperties;
  /** Hears what a developer should see. Without it, the console of the browser. */
  readonly report?: (problem: Error) => void;
};

/** The proposed component signature. It is a declaration only: no implementation in this draft. */
export declare function Editor<C extends AnyCanvas>(props: EditorProps<C>): ReactNode;
