import { type InferOutput, literal, number, object, record, string, variant } from "valibot";

export const Reading = object({
  timeMs: number(),
  cpuMs: number(),
  serverPeakKiB: number(),
  tabsPeakKiB: number(),
  serverKeptKiB: number(),
  tabsKeptKiB: number(),
});

export type Reading = InferOutput<typeof Reading>;

export const Round = variant("tag", [
  object({ tag: literal("right"), readings: record(string(), Reading) }),
  object({ tag: literal("wrong"), where: string(), expected: string(), got: string() }),
]);

export type Round = InferOutput<typeof Round>;
