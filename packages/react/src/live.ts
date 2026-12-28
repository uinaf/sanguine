import { type CanvasOptions, openCanvas } from "@sanguine.build/client/browser";
import type { AnyCanvas } from "@sanguine.build/core/define";
import { createElement, type ReactNode } from "react";

import type { Opened } from "./hooks.ts";
import { newShare } from "./share.ts";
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

const share = newShare<Opened>();
const numbers = new WeakMap<AnyCanvas, number>();
let newest = 0;

function numberOf(canvas: AnyCanvas): number {
  const known = numbers.get(canvas);

  if (known !== undefined) {
    return known;
  }

  newest += 1;
  numbers.set(canvas, newest);

  return newest;
}

type Pass = NonNullable<CanvasOptions["getPass"]>;

const passNumbers = new WeakMap<Pass, number>();
let newestPass = 0;

function numberOfPass(getPass: Pass | undefined): number {
  if (getPass === undefined) {
    return 0;
  }

  const known = passNumbers.get(getPass);

  if (known !== undefined) {
    return known;
  }

  newestPass += 1;
  passNumbers.set(getPass, newestPass);

  return newestPass;
}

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

  const open = (): Promise<Opened> =>
    openCanvas(canvas, {
      ...{ url, id, report },
      ...(coreUrl === undefined ? null : { coreUrl }),
      ...(getPass === undefined ? null : { getPass }),
    });

  const group = JSON.stringify([numberOf(canvas), id, url, String(coreUrl ?? "")]);
  const key = JSON.stringify([group, numberOfPass(getPass)]);

  return createElement(
    Shown,
    {
      ...{ key, use: () => share({ id, key, group }, open), report },
      views: new Map(Object.entries(views)),
    },
    children,
  );
}
