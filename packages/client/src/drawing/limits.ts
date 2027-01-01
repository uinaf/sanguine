/** The longest order key allowed by Place.order. */
export const orderBytes = 64;

/**
 * Cursors and unfinished strokes. They are never saved. `sampleMs`: how often a page sends its newest
 * sample. `staleMs`: how long a peer stays without a newer one. `maxPoints`: the newest points of an
 * unfinished stroke. `maxBytes`: the largest message, and what may wait in the socket of a page.
 */
export const presence = {
  ...{ sampleMs: 25, staleMs: 3000, maxPoints: 128, maxBytes: 8192 },
  ...{ firstRetryMs: 500, longestRetryMs: 10_000 },
  ...{ maxCoordinate: 1e6, maxWriter: 128 },
};

/** One round on the small room (W9). Keep at most a full selection from each of 100 editors. */
export const drags = { sampleMs: 60, selection: 32, places: 3200 };
