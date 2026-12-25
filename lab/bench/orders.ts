import { boolean, type InferOutput, number, object, optional } from "valibot";

/**
 * Two timers never end: a page looks for closed tabs, and a server says that it still has its
 * canvases. No step causes them, so the bench does not wait for a timer of this length. Another timer can have it by
 * chance. So one such time more passes at the end of each step.
 */
export const endlessMs = 1000;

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
