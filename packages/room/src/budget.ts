export const patience = { answerMs: 5000, betweenMs: 100, longestBetweenMs: 5000, attempts: 5 };

/**
 * One group for the core. Each edit fits alone. To read a group, the core needs up to three times
 * its bytes and 1 KiB for each item, so less than 56 MiB.
 */
export const limits = { proposals: 256, items: 32_000, bytes: 8 * 1024 * 1024 };

export const maxEntries = 10_000;

/**
 * 0.5 s on a link of 1 Mbit/s, where a client leaves after 10 s without a whole message. The core
 * also loads pieces of this size, and never gives the memory of its largest message back.
 */
export const maxEntriesBytes = 64 * 1024;

/** The most that a core may take after it loaded 10,000 objects and 10,000 entries. */
export const loadedCoreBytes = 16 * 1024 * 1024;

/** More than the core gets with each edit: the longest name of an author and what is around it. */
export const proposalBytes = 256;

/** How long the room answers no new edit of a client whose edit stopped a core (R3). */
export const blockedMs = 60_000;

/**
 * How many edits that trapped, clients that wait and edits to decide alone a canvas remembers. All
 * three together take less than 1 MB. An edit that is forgotten can stop the room again, and a client
 * that is forgotten waits no longer.
 */
export const maxTraps = 1000;

/** How often the newest place of each dragged object goes out. In the trial for #40 it was the same. */
export const dragsMs = 60;

/**
 * What one client may drag in one round, about 100 objects with two fields each. For a reader this is
 * 2.2 Mbit/s. It is a guess, and #89 decides how a larger group moves.
 */
export const dragBytes = 16 * 1024;
