import { boolean, type InferOutput, number, object, optional } from "valibot";

/**
 * Three timers never end: a page looks for closed tabs, a server says that it still has its canvases,
 * and the server of the lab looks whether it stood still. No step causes them, so the bench does not
 * wait for one of each in the server and one in each tab.
 */
export const endlessMs = { tab: 1000, claims: 1000, watch: 250 };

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
