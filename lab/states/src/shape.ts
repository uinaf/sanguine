import { array, type InferOutput, nullable, object, optional, picklist, string } from "valibot";

export const wirePath = "/states/wire/";
export const listPath = "/states/list";

/** The page calls it with its visit once it shows the canvas. */
export const shownPath = "/states/shown/";

const Setup = object({
  device: optional(picklist(["refuses", "full", "tiny", "blocked"])),
  closedTab: optional(picklist(["change", "missing", "stop", "undo", "others", "unreadable"])),
  passes: optional(picklist(["once", "never", "once, then no access", "no access"])),
  isWithoutCore: optional(picklist(["yes"])),
  change: optional(picklist(["move", "flood", "wrong", "stop", "undo"])),
  hand: optional(picklist(["title"])),
  changesOnce: optional(nullable(string())),
});

export type Setup = InferOutput<typeof Setup>;

export const List = array(
  object({ name: string(), group: string(), proof: string(), setup: Setup }),
);

export type List = InferOutput<typeof List>;
