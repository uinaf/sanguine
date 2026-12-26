import type { Made } from "./load.ts";
import type { Samples } from "./told.ts";

export type Bounds = { readonly low: number; readonly high: number };

export type Lag = {
  readonly name: string;
  readonly ms: ReadonlyArray<Bounds>;
  readonly entries: ReadonlyArray<Bounds>;
};

function headAt(savedAt: ReadonlyArray<number>, now: number): number {
  let [low, high] = [1, savedAt.length];

  while (low < high) {
    const middle = (low + high) >> 1;

    if ((savedAt[middle] ?? Number.POSITIVE_INFINITY) <= now) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low - 1;
}

/**
 * Bounds how far behind the committed head each connection was when it was sampled. The server gives an
 * entry its saved_at before it decides and commits it (room.ts, decide), so saved_at is at or before
 * the commit. An answer is released only after the commit, so the moment an answer arrives is at or
 * after it. So for the oldest entry that a connection has not applied: the wait is at most `now -
 * savedAt[p]` and at least `now - the first answer that showed p saved`; the entries behind are at most
 * `headAt(savedAt) - applied` and at least the answered head minus `applied`. What a connection has
 * received but not applied counts as not applied.
 */
export function lagsOf(
  made: ReadonlyArray<Made>,
  stored: ReadonlyArray<{ readonly mark: number; readonly position: number }>,
  samples: ReadonlyArray<Samples>,
  savedAt: ReadonlyArray<number>,
): ReadonlyArray<Lag> {
  const places = new Map(stored.map(({ mark, position }) => [mark, position]));

  const answered = made.flatMap(
    ({ mark, end, at, ms }): Array<{ position: number; at: number }> => {
      const position = places.get(mark);

      return end === "saved" && ms !== null && position !== undefined
        ? [{ position, at: at + ms }]
        : [];
    },
  );

  const reveal = new Array<number>(savedAt.length).fill(Number.POSITIVE_INFINITY);

  for (const { position, at } of answered) {
    reveal[position] = Math.min(reveal[position] ?? Number.POSITIVE_INFINITY, at);
  }

  const revealedAt = new Array<number>(savedAt.length).fill(Number.POSITIVE_INFINITY);
  let soonest = Number.POSITIVE_INFINITY;

  for (let at = savedAt.length - 1; at >= 1; at -= 1) {
    soonest = Math.min(soonest, reveal[at] ?? Number.POSITIVE_INFINITY);
    revealedAt[at] = soonest;
  }

  const byTime = answered.toSorted((one, other) => one.at - other.at);
  let furthest = 0;

  const answeredHeads = byTime.map(({ position, at }) => ({
    at,
    position: (furthest = Math.max(furthest, position)),
  }));

  const headByAnswer = (now: number): number => {
    let [low, high] = [0, answeredHeads.length];

    while (low < high) {
      const middle = (low + high) >> 1;

      if ((answeredHeads[middle]?.at ?? Number.POSITIVE_INFINITY) <= now) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }

    return answeredHeads[low - 1]?.position ?? 0;
  };

  return samples.flatMap(({ at, who }) =>
    who.map(({ name, applied }) => {
      const each = applied.map((position, index): { ms: Bounds; entries: Bounds } => {
        const now = at[index] ?? 0;
        const behindHigh = Math.max(0, headAt(savedAt, now) - position);
        const behindLow = Math.max(0, headByAnswer(now) - position);
        const missing = position + 1;
        const saved = savedAt[missing];
        const revealed = revealedAt[missing] ?? Number.POSITIVE_INFINITY;

        return {
          ms: {
            low: behindLow === 0 || revealed > now ? 0 : now - revealed,
            high: behindHigh === 0 || saved === undefined ? 0 : Math.max(0, now - saved),
          },
          entries: { low: behindLow, high: behindHigh },
        };
      });

      return {
        name,
        ms: each.map(({ ms }) => ms),
        entries: each.map(({ entries }) => entries),
      };
    }),
  );
}
