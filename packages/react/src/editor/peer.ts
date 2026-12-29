import type { Peer } from "@sanguine.build/client/drawing";
import { createElement, type ReactNode } from "react";

import { Place } from "./place.ts";

/** The cursor of somebody else, and the stroke that they have not finished. */
export function PeerView({ peer: { at, color, trail } }: { readonly peer: Peer }): ReactNode {
  const d = trail.map(({ x, y }, index) => `${index === 0 ? "M" : "L"}${x} ${y}`).join("");
  const look = { "data-color": color, "aria-hidden": true };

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
      createElement("div", { className: "sanguine-cursor", ...look }),
    ),
  ];
}
