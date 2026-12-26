import { farthest, maxCount } from "./messages.ts";
import type { Change, Field, From, Place, Point } from "./messages.ts";

/** An order key as in the examples of SPEC.md: hex, and `80` when nobody cares. */
export const keyOf = (hex = "80"): Uint8Array => Uint8Array.from(Buffer.from(hex, "hex"));

export const longestKey: Uint8Array = new Uint8Array(maxCount.orderKey).fill(255);

/** The parent "" is the canvas itself. */
export const placeIn = (parentId: string, hex?: string): Place => ({ parentId, order: keyOf(hex) });

export const zero: Point = { x: 0, y: 0 };
export const farPoint: Point = { x: farthest, y: -farthest };

/** What a new object needs when nobody cares where it is. */
export const atTop = { place: placeIn(""), point: zero } as const;

export const fromTop: From = { parentId: "" };

export const make = (
  objectId: string,
  parentId = "",
  {
    hex,
    point = zero,
    fields = [],
  }: { hex?: string; point?: Point; fields?: ReadonlyArray<Field> } = {},
): Change => ({
  kind: {
    case: "create",
    value: { objectId, type: "t", place: placeIn(parentId, hex), point, fields },
  },
  seenUpTo: 0,
});

export const drag = (objectId: string, parentId: string, x: number, y = 0): Change => ({
  kind: { case: "setPoint", value: { type: "t", objectId, from: { parentId }, point: { x, y } } },
  seenUpTo: 0,
});

export const reorder = (objectId: string, parentId: string, hex: string): Change => ({
  kind: { case: "setOrder", value: { type: "t", objectId, from: { parentId }, order: keyOf(hex) } },
  seenUpTo: 0,
});

/** Without `from` when that is null. */
export const move = (
  objectId: string,
  from: string | null,
  parentId: string,
  { hex, point = zero }: { hex?: string; point?: Point } = {},
): Change => ({
  kind: {
    case: "move",
    value: {
      type: "t",
      objectId,
      ...(from !== null && { from: { parentId: from } }),
      place: placeIn(parentId, hex),
      point,
    },
  },
  seenUpTo: 0,
});

export const remove = (objectId: string, parentId = ""): Change => ({
  kind: { case: "delete", value: { type: "t", objectId, from: { parentId } } },
  seenUpTo: 0,
});
