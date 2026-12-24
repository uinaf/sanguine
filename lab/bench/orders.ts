import { type InferOutput, number, object, optional } from "valibot";

/** What the bench tells the server: let this much time pass, then say what you have done so far. */
export const Order = object({ passMs: number() });

export const Inside = object({
  allocations: number(),
  peakKiB: number(),
  rows: number(),
  clockMs: number(),
  nextMs: optional(number()),
});

export type Inside = InferOutput<typeof Inside>;
