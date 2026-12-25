import { array, type InferOutput, nullable, object, optional, picklist, string } from "valibot";

export const wirePath = "/states/wire/";
export const listPath = "/states/list";

const Setup = object({
  device: optional(picklist(["refuses", "full", "unreadable"])),
  passes: optional(picklist(["once", "never", "once, then no access", "no access"])),
  isWithoutCore: optional(picklist(["yes"])),
  change: optional(picklist(["move", "flood"])),
  changesOnce: optional(nullable(string())),
});

export type Setup = InferOutput<typeof Setup>;

export const List = array(
  object({ name: string(), group: string(), proof: string(), setup: Setup }),
);

export type List = InferOutput<typeof List>;
