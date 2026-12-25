import { decodeEntry } from "@sanguine.build/proto/v1";

/** Gives the time of each group. `now` may jump back, here or between two servers, and the log never does. */
export function newTimes(now: () => number, log: ReadonlyArray<Uint8Array>): () => number {
  const newest = log.at(-1);
  const entry = newest && decodeEntry(newest);
  let latest = entry?.ok === true ? entry.value.savedAt : 1;

  return () => {
    latest = Math.max(Math.trunc(now()), latest);

    return latest;
  };
}
