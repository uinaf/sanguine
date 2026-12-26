import type { Made } from "./load.ts";

export type Flow = {
  /** Of the edits, for each second in which everybody had to work. */
  readonly made: number;
  readonly saved: number;
  /** The most edits that waited for an answer at one moment, and how many did when the work was over. */
  readonly mostOpen: number;
  readonly openAtEnd: number;
  /** From the end of the work to the last answer. It is infinite when an edit never had one. */
  readonly lastAnswerMs: number;
};

/** What the crowd got done, and what piled up. `from` is when the work began. */
export function flowOf(
  all: ReadonlyArray<Made>,
  { from, seconds }: { readonly from: number; readonly seconds: number },
): Flow {
  const till = from + seconds * 1000;
  const answeredAt = ({ at, ms }: Made): number => at + (ms ?? Number.POSITIVE_INFINITY);
  const inTime = all.filter(({ at }) => at >= from && at <= till);

  const steps = [
    ...all.map((each) => ({ at: each.at, by: 1 })),
    ...all.map((each) => ({ at: answeredAt(each), by: -1 })),
  ].toSorted((one, other) => one.at - other.at || one.by - other.by);

  let [open, mostOpen] = [0, 0];

  for (const { by } of steps) {
    open += by;
    mostOpen = Math.max(mostOpen, open);
  }

  return {
    made: inTime.length / seconds,
    saved:
      inTime.filter((each) => each.end === "saved" && answeredAt(each) <= till).length / seconds,
    mostOpen,
    openAtEnd: inTime.filter((each) => answeredAt(each) > till).length,
    lastAnswerMs: Math.max(0, ...all.map((each) => answeredAt(each) - till)),
  };
}
