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

/** The memory of a core that loaded 10,000 objects and 10,000 entries. A test measures it. */
export const loadedCoreBytes = 18 * 1024 * 1024;

/** More than the core gets with each edit: the longest name of an author and what is around it. */
export const proposalBytes = 256;
