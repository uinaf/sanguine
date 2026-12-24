import { expect, test } from "vite-plus/test";

import { lossesOf, mistakeOf, placesOf } from "./fields.ts";
import type { Place } from "./fields.ts";
import { noticed, withMistake } from "./sensitive.ts";

const invisible: Readonly<Record<string, string>> = {
  "CoreInput.stored.head, in 32 bits": "it needs 2^32 entries",
  "CoreInput.dropped.head, in 32 bits": "it needs 2^32 entries",
  "CoreInput.preview.proposals.edit.changes.create.fields, backwards":
    "a preview only shows objects, and their fields are sorted",
};

const half = <T>(all: ReadonlyArray<T>, wanted: 0 | 1): ReadonlyArray<T> =>
  all.filter((_, at) => at % 2 === wanted);

const mistakenIn = (place: Place): string => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const failure = withMistake(place, mistakeOf(place), seed);

    if (failure !== null) {
      return failure === "no failure" ? `not noticed in seed ${seed}` : "noticed";
    }
  }

  return "no output has it";
};

/** Two files share the fields, because files run at the same time. */
export const testFields = (wanted: 0 | 1): void => {
  const losses = placesOf("CoreInput")
    .flatMap((place) =>
      lossesOf(place).map((loss) => ({ place, loss, name: `${place.name}, ${loss.name}` })),
    )
    .filter(({ name }) => !(name in invisible));

  test.for(half(losses, wanted))(
    "a core is caught that takes $name",
    { timeout: 120_000 },
    ({ place, loss }) => {
      const result = noticed(place, loss, 200);
      expect(result === "never" || result === "unseen" ? result : "noticed").toBe("noticed");
    },
  );

  test.for(half(placesOf("CoreOutput"), wanted))(
    "a mistake is noticed in $name",
    { timeout: 120_000 },
    (place) => {
      expect(mistakenIn(place)).toBe("noticed");
    },
  );
};
