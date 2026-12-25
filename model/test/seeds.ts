import { verifyRange } from "../src/verify-range.ts";

/** The wide run is a task of this folder. CI runs it once a day, not in every `verify`. */
export const isWide = process.env["MODEL_WIDE"] === "1";

export const range = (first: number, last: number): ReadonlyArray<number> =>
  Array.from({ length: last - first + 1 }, (_, at) => first + at);

/** Each planted break fails in one of them. */
export const plantedSeeds = isWide ? range(1, 100) : [3, 6, 48, 41, 21, 36, 61, 8, 56, 76, 2];

export const verifySeeds = range(verifyRange.seed, verifyRange.seed + verifyRange.sequences - 1);
