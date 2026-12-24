import { verifyRange } from "../src/verify-range.ts";

/** The wide run is a task of this folder. CI runs it once a day, not in every `verify`. */
export const isWide = process.env["MODEL_WIDE"] === "1";

export const range = (first: number, last: number): ReadonlyArray<number> =>
  Array.from({ length: last - first + 1 }, (_, at) => first + at);

/** Each planted break fails in one of them. In 93, a resend stands beside the edit that is stored. */
export const plantedSeeds = isWide ? range(1, 100) : [93, 31, 37, 190, 58, 69, 39, 3151, 59];

export const verifySeeds = range(verifyRange.seed, verifyRange.seed + verifyRange.sequences - 1);
