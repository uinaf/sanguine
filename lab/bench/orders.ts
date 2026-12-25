import { boolean, type InferOutput, number, object, optional } from "valibot";

/**
 * How often a server says that it still has its canvases. It never stops, and no step causes it, so
 * the bench does not wait for the end of this timer.
 */
export const keepsEveryMs = 1000;

/** What the bench tells the server: let this much time pass, then say what you have done so far. */
export const Order = object({
  passMs: number(),
  collect: boolean(),
  hold: optional(boolean()),
});

export type Order = InferOutput<typeof Order>;

export const Load = object({ cpuMs: number(), keptKiB: number(), peakKiB: number() });

export type Load = InferOutput<typeof Load>;

export const Inside = object({
  allocations: number(),
  peakKiB: number(),
  rows: number(),
  load: Load,
  clockMs: number(),
  nextMs: optional(number()),
  held: number(),
});

export type Inside = InferOutput<typeof Inside>;
