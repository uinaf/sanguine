export const patience = { answerMs: 5000, betweenMs: 100, longestBetweenMs: 5000 };

/**
 * One group for the core. Each edit fits alone. To read a group, the core needs less than 56 MiB: the
 * heaviest one that we could make took 41 MiB. Three undos of the largest kind took 7 MiB.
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

/** An edit that the core gives back wrongly counts for this long. */
export const heldMs = 60_000;

/**
 * So many people with such an edit mean that the server is broken. Not so many clients, because one
 * person can open many tabs, and would then close the canvas for everybody.
 */
export const heldPeople = 3;

/**
 * How many edits that trapped, clients that wait, edits to decide alone and edits that are held a
 * canvas remembers. All together take less than 1 MB. An edit that is forgotten can stop the room
 * again, and a client that is forgotten waits no longer.
 */
export const maxTraps = 1000;
