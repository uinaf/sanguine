import type { WrittenObject } from "@sanguine.build/core";
import type { Mark } from "../../apps/www/src/drawing/surface.ts";

export const undoWriter = "Undo";

export function markOf({ id, fields }: WrittenObject): Mark {
  const ink = fields.find((field) => field.name === "ink");

  if (ink?.value.kind.case !== "text") {
    throw new Error("Missing ink");
  }

  const { writer } = ink;

  return {
    id,
    ink: ink.value.kind.value,
    writer: writer.id === undoWriter && writer.agent ? writer.agent.personId : writer.id,
  };
}
