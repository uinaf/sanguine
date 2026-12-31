import { type CanvasOptions, openCanvas } from "@sanguine.build/client/browser";
import type { AnyCanvas } from "@sanguine.build/core/define";
import { createElement, type ReactNode } from "react";

import { sharedCanvas } from "./editor/opened.ts";
import { Shown, type Views } from "./shown.ts";

export type { NodeProps, Views } from "./shown.ts";

export type LiveCanvasProps<C extends AnyCanvas> = {
  readonly canvas: C;
  /** The component for each type of node. */
  readonly views: Views<C>;
  /** Which canvas of this kind it is. Without it, the name of the definition. */
  readonly id?: string;
  /** The address of the canvas. Without it, the one of `startLocalServer` on the server of the page. */
  readonly url?: string | URL;
  /** Where `core.wasm` is, when the page does not find it by itself. */
  readonly coreUrl?: string | URL;
  /**
   * Asks your backend for a signed pass of the person who is signed in. `null`: no access. Give a
   * stable function; when it changes, the canvas closes and opens again with the new one.
   */
  readonly getPass?: CanvasOptions["getPass"];
  /** Hears what a developer should see. Without it, the console of the browser. */
  readonly report?: (problem: Error) => void;
  /** Stands before the nodes, inside the canvas, once everything that was saved is there. */
  readonly children?: ReactNode;
};

/** Shows one canvas and keeps it live. Give `views` and `canvas` from outside of a component. */
export function LiveCanvas<C extends AnyCanvas>(props: LiveCanvasProps<C>): ReactNode {
  const {
    canvas,
    views,
    children,
    coreUrl,
    getPass,
    id = canvas.name,
    report = reportError,
  } = props;

  const url = String(props.url ?? `/sanguine/canvas/${encodeURIComponent(canvas.name)}`);

  const { key, use } = sharedCanvas(canvas, { id, url, coreUrl, getPass }, () =>
    openCanvas(canvas, {
      ...{ url, id, report },
      ...(coreUrl === undefined ? null : { coreUrl }),
      ...(getPass === undefined ? null : { getPass }),
    }),
  );

  return createElement(
    Shown,
    { ...{ key, use, report }, views: new Map(Object.entries(views)) },
    children,
  );
}
