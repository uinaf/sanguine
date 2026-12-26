import type { Made } from "./load.ts";
import type { Samples } from "./told.ts";

export type Lag = {
  readonly name: string;
  /** For each sample: how long an entry that this one did not have had been saved already. */
  readonly ms: ReadonlyArray<number>;
  readonly entries: ReadonlyArray<number>;
};

type Saved = { readonly position: number; readonly at: number };

function firstWhere<T>(all: ReadonlyArray<T>, isTrue: (each: T) => boolean): number {
  let [low, high] = [0, all.length];

  while (low < high) {
    const middle = (low + high) >> 1;
    const each = all[middle];

    if (each !== undefined && isTrue(each)) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }

  return low;
}

/**
 * Compares how far everybody was with what the server had said is saved, by its answers and the places in
 * the log. An answer also says that everything before it is saved. The real head can be a little further,
 * because the newest answers were still on their way, so a lag is never told too large.
 */
export function lagsOf(
  made: ReadonlyArray<Made>,
  stored: ReadonlyArray<{ readonly mark: number; readonly position: number }>,
  samples: ReadonlyArray<Samples>,
): ReadonlyArray<Lag> {
  const places = new Map(stored.map(({ mark, position }) => [mark, position]));

  const saved = made.flatMap(({ mark, end, at, ms }): Array<Saved> => {
    const position = places.get(mark);

    return end === "saved" && ms !== null && position !== undefined
      ? [{ position, at: at + ms }]
      : [];
  });

  const byPlace = saved.toSorted((a, b) => a.position - b.position);
  let soonest = Number.POSITIVE_INFINITY;

  const knownAt = byPlace
    .toReversed()
    .map(({ position, at }) => ({ position, at: (soonest = Math.min(soonest, at)) }))
    .toReversed();

  let furthest = 0;

  const heads = saved
    .toSorted((a, b) => a.at - b.at)
    .map(({ position, at }) => ({ at, position: (furthest = Math.max(furthest, position)) }));

  return samples.flatMap(({ at, who }) =>
    who.map(({ name, positions }) => {
      const each = positions.map((position, index) => {
        const now = at[index] ?? 0;
        const missing = knownAt[firstWhere(knownAt, (one) => one.position > position)];
        const head = heads[firstWhere(heads, (one) => one.at > now) - 1];

        return {
          ms: Math.max(0, now - (missing?.at ?? now)),
          entries: Math.max(0, (head?.position ?? 0) - position),
        };
      });

      return { name, ms: each.map(({ ms }) => ms), entries: each.map(({ entries }) => entries) };
    }),
  );
}
