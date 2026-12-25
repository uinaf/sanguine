import type { Create, Delete, Place, Point } from "../../../proto/gen/v1.ts";

export const top: Place = { parentId: "", order: Uint8Array.of(128) };
export const zero: Point = { x: 0, y: 0 };

/** What every new object needs, at the top of the canvas. */
export const atTop = { place: top, point: zero } satisfies Partial<Create>;

/** The same for an object that is stored. The first writer wrote both. */
export const heldAtTop = { ...atTop, placeWriter: 1, pointWriter: 1 };

export const fromTop = { from: { parentId: "" } } satisfies Partial<Delete>;

export const farthest = 2 ** 47 - 1;

/** As long as a place and a point can be. */
export const longPlace: Place = {
  parentId: "x".repeat(64),
  order: new Uint8Array(64).fill(255),
};

export const longPoint: Point = { x: -farthest, y: -farthest };
