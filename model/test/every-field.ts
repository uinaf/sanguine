import { expect, test } from "vite-plus/test";

import { lossesOf, mistakeOf, placesOf } from "./fields.ts";
import { lossTrial, mistakeTrial, sources, sweep } from "./sensitive.ts";

const invisible: ReadonlyArray<readonly [RegExp, string]> = [
  [/^CoreOutput\b.*: unknown, not seen$/u, "a correct core writes nothing unknown"],
  [
    /^CoreInput\.load\.entries.*: unknown, not seen$/u,
    "a core loads a field that it does not know",
  ],
  [
    /^CoreOutput\b.*\.entries\.format, (?:at most 3|without its lowest bit)$/u,
    "a core writes format 2, and this does not change it",
  ],
  [/^CoreInput\.load\.entries\.format, at most 3$/u, "a core refuses 3 and every later format"],
  [/^CoreInput\.load\.entries\.saved_at, /u, "a core does nothing with a time that it loads"],
  [
    /\.(?:head|expected_head|position|to_send\.after), in 32 bits$/u,
    "it needs a log of 2^32 entries",
  ],
  [
    /^CoreOutput\.(?:view|shown|changes)\.more, always yes$/u,
    "no is a field left out, and a mistake adds it",
  ],
  [
    /^CoreInput\.(?:read|changes)\.page, (?:at most 3|without its lowest bit)$/u,
    "it needs an answer of 4 pages",
  ],
  [
    /^CoreInput\.(?:load|preview)\b.*\.(?:create|created)\.fields, backwards$/u,
    "the answer has no entry, and a copy has its fields in their own order",
  ],
];

const losses = (["CoreInput", "CoreOutput"] as const)
  .flatMap((side) =>
    placesOf(side).flatMap((place) => lossesOf(place).map((loss) => lossTrial(side, place, loss))),
  )
  .filter(({ name }) => !invisible.some(([pattern]) => pattern.test(name)));

const mistakes = placesOf("CoreOutput").map((place) => mistakeTrial(place, mistakeOf(place)));

const trials = [...losses, ...mistakes];

/** Two files share the trials, because files run at the same time. */
export const testFields = (half: 0 | 1): void => {
  const mine = trials.filter((_, at) => at % 2 === half);
  const { takeNext, resultOf } = sweep(mine);

  test.for(sources)("the changes that nothing noticed yet meet: $name", () => {
    expect(takeNext).not.toThrow();
  });

  test.for(mine)("verify notices $name", ({ name }) => {
    expect(resultOf(name)).toBe("noticed");
  });
};
