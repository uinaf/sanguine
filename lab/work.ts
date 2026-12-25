import type { Work } from "@sanguine.build/client";
import type { Change } from "@sanguine.build/proto/v1";

/** What a work changes itself. The start and the end of a run change nothing. */
export const changesOf = (work: Work): ReadonlyArray<Change> =>
  work.kind === "changes" ? work.changes : [];
