import { type Owned, planOf } from "./edits.ts";
import type { Made, Plan } from "./load.ts";

/** One edit of the list, and how long its author waited. What did not happen is endless. */
export type Waited = {
  readonly planned: Owned;
  readonly made: Made | undefined;
  /** From the planned moment to "saved". So whatever holds an edit back counts, the crowd itself too. */
  readonly whole: number;
  readonly untilSent: number;
  /** From there to "saved". */
  readonly untilSaved: number;
};

const never = Number.POSITIVE_INFINITY;

/** Every edit that had to be made, also one that nobody made. `from` is when the work began. */
export function waitsOf(plan: Plan, from: number, all: ReadonlyArray<Made>): ReadonlyArray<Waited> {
  const made = Map.groupBy(all, ({ mark }) => mark);

  return [...planOf(plan).values()].map((planned) => {
    const rows = made.get(planned.mark) ?? [];
    const mine = rows.find(({ end }) => end !== "saved") ?? rows[0];

    if (mine === undefined) {
      return { planned, made: mine, whole: never, untilSent: never, untilSaved: never };
    }

    const late = Math.max(0, mine.at - from - planned.at);
    const isSaved = mine.end === "saved" && mine.ms !== null;
    const { sentMs, ms } = mine;

    return {
      ...{ planned, made: mine },
      whole: isSaved ? late + (ms ?? never) : never,
      untilSent: sentMs === null ? never : late + sentMs,
      untilSaved: isSaved && sentMs !== null ? (ms ?? never) - sentMs : never,
    };
  });
}
