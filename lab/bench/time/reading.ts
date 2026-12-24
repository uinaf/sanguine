import { type InferOutput, literal, number, object, record, string, variant } from "valibot";

const entries = {
  timeMs: number(),
  cpuMs: number(),
  serverPeakKiB: number(),
  tabsPeakKiB: number(),
  serverKeptKiB: number(),
  tabsKeptKiB: number(),
};

/** What one step used in one round. */
export const Reading = object(entries);

export type Reading = InferOutput<typeof Reading>;

export type Name = keyof Reading;

export const Steps = record(string(), Reading);

export type Steps = InferOutput<typeof Steps>;

export const Round = variant("tag", [
  object({ tag: literal("right"), readings: Steps }),
  object({ tag: literal("wrong"), where: string(), expected: string(), got: string() }),
]);

export type Round = InferOutput<typeof Round>;
