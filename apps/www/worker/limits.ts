import { presenceLimits } from "@sanguine.build/client/drawing";
import { placeKeptMs } from "../src/drawing/limits.ts";

/**
 * Only for approved testers. A public host needs numbers from a load test (#664).
 * `heldMs` starts when the entrance notices a lost connection. It includes the time to get a new
 * pass and open the socket. A place that waits still counts as taken.
 */
export const seats = { most: 16, eachProfile: 8, heldMs: placeKeptMs };

/** Connections without a good pass yet. They have no place. Pages that return have room besides these. */
export const lobby = { most: 16, eachProfile: 8 };

/**
 * `each`: the live profiles of one tester. `seconds`: how long one lasts after its last visit.
 */
export const profiles = { each: 16, seconds: 30 * 24 * 60 * 60 };

/** `most` seconds also bounds how long a tester who lost access stays connected. */
export const passSeconds = { most: 600 };

/** `queued`: what may wait for a page that reads too slowly. One entry can have 4 MiB. */
export const sockets = { helloMs: 5000, answerMs: 10_000, queuedBytes: 6 * 1024 * 1024 };

/** How long the owner waits for the drawing to store a removal. After a start it can take 6 seconds. */
export const removalAnswerMs = 10_000;

/** How long the owner waits for a page or a change of marks. The Worker loads the whole drawing for it. */
export const ownerAnswerMs = 10_000;

/** A message with a pass is never larger. */
export const passMessageBytes = 8 * 1024;

/**
 * Allow two stale windows of buffered input after a stall, including obsolete packets before
 * the live ones. Longer floods reconnect. Each tab regains one packet per relay interval.
 */
export const presence = {
  bytes: presenceLimits.maxBytes,
  everyMs: Math.ceil(presenceLimits.sampleMs / 2),
  burst: Math.ceil((2 * presenceLimits.staleMs) / presenceLimits.sampleMs),
  staleMs: presenceLimits.staleMs,
};

/** `againMs`: how soon an unknown key may ask for the list again. */
export const accessKeys = { keptMs: 300_000, againMs: 30_000, answerMs: 5000 };

export const assertion = { length: 8192, aheadSeconds: 60, longestSeconds: 24 * 60 * 60 };
