export const rowBytes = 1024;

/** A part of a log ends with the entry that reaches this size. */
export const partBytes = 1024 * 1024;

/** After so many wrong snapshots in a row, no other one begins until the operator allows it (P2). */
export const mostWrong = 2;

/** Of one name. A row of an index in Postgres takes about 2,700 bytes, and four names fit in it. */
export const nameBytes = 512;

/** The room already asks again after 5 s. An answer that comes after these 10 s helps nobody. */
export const patience = { answerMs: 10_000 };

/**
 * When so many writes have waited this long for a standby, Postgres refuses every other write of the
 * journal. Nothing but the standby ends such a write, and each one keeps a connection of the server.
 */
export const lateWrites = { most: 10, afterMs: 1000 };
