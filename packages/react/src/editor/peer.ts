import type { Peer } from "@sanguine.build/client/drawing";
import { createElement, type CSSProperties, type ReactNode } from "react";

import { Place } from "./place.ts";

type PeerProps = { readonly peer: Peer; readonly name?: string | undefined };

/** The cursor of somebody else, and the stroke that they have not finished. */
export function PeerView({ peer: { at, color, trail }, name }: PeerProps): ReactNode {
  const d = trail.map(({ x, y }, index) => `${index === 0 ? "M" : "L"}${x} ${y}`).join("");
  const look = { "data-color": color, "aria-hidden": true };

  const place: CSSProperties & Record<`--${string}`, number> = {
    "--sanguine-x": at.x,
    "--sanguine-y": at.y,
  };

  return [
    d !== "" &&
      createElement(
        "svg",
        { key: "trail", className: "sanguine-trail", ...look },
        createElement("path", { d }),
      ),
    createElement(
      Place,
      { key: "cursor", ...at },
      createElement(
        "div",
        { className: "sanguine-peer", style: place, ...look },
        createElement("div", { className: "sanguine-cursor", ...look }),
        name !== undefined &&
          name !== "" &&
          createElement("span", { className: "sanguine-name" }, name),
      ),
    ),
  ];
}
