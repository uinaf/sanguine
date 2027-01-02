/** How long the entrance keeps a disconnected page's place, including the time to get a new pass. */
export const placeKeptMs = 10_000;

/** How long an agent stays paused. Its page asks again three times as often, and without that it goes on. */
export const pausedMs = 9000;
