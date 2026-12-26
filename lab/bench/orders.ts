import { boolean, type InferOutput, number, object, optional } from "valibot";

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
  transactions: number(),
  load: Load,
  clockMs: number(),
  nextMs: optional(number()),
  held: number(),
});

export type Inside = InferOutput<typeof Inside>;
