export const rowBytes = 1024;

/**
 * What an entry costs beside its own bytes in the room's estimate. In Node, 1,000,000 entries of 122
 * bytes took 329 bytes for each, their own bytes among them. A page of the log charges this for each
 * row too, so that the newest page and the next read fit beside each other (#618).
 */
export const eachEntryBytes = 210;

/** A page of a log ends with the entry that reaches this size, and counts the overhead of its rows. */
export const partBytes = 1024 * 1024;

/** The same in a Durable Object. It has 128 MB for everything, and the way to its SQLite is short. */
export const objectPartBytes = 64 * 1024;

/**
 * Of a part of a snapshot, packed. It has at most 256 KiB before that, and what cannot be packed gets about
 * 100 bytes larger.
 */
export const packedPartBytes = 257 * 1024;

/** After so many wrong snapshots in a row, no other one begins until the operator allows it (P2). */
export const mostWrong = 2;

/** Of one name. A row of an index in Postgres takes about 2,700 bytes, and four names fit in it. */
export const nameBytes = 512;

/**
 * A claim lasts this long after somebody extended it (O2). After `goneMs` without that, another
 * server may take it when nobody answers at the address of the owner (O9).
 */
export const claimTimes = { lastsMs: 5000, goneMs: 2000 };

/**
 * A canvas that has not asked for space for so long does not wait for it any more. A room asks again after
 * 5 s at most, and an answer can take 10 s.
 */
export const fullForMs = 20_000;

/**
 * Of one Durable Object. When its SQLite is full, `workerd` ends the object at each save, so the journal
 * stops before that. The reserve is a hundredth of the limit, and at least `leastReserveBytes`. It covers
 * what a save takes above the bytes of its entries, and every write that is not checked. Client ids may
 * use half of it, so that a page can still open, and a Stop three quarters.
 *
 * The usual limit is the one of the Free plan. Too low a limit makes edits wait. Too high a one lets the
 * object start again and again.
 */
export const objectSpace = { usualBytes: 1_000_000_000, leastReserveBytes: 8 * 1024 * 1024 };

/**
 * Of the disk below a SQLite file. Saving stops while less than `reserveBytes` is free. A canvas can still
 * open and be read, because its claim, client ids and a Stop use the reserve. Measured: a save takes up to
 * 4.5 MiB more than the bytes of its entries, because it is in the WAL and in the file. An hour of claims
 * takes 4 MiB, because SQLite uses the WAL again. So 23 MiB are left after the last save. New pages come in
 * down to 16 MiB, and a Stop is saved down to 8, which is still enough for the claims. With `enoughBytes`,
 * the largest entry fits too.
 */
export const fileSpace = { reserveBytes: 32 * 1024 * 1024, enoughBytes: 40 * 1024 * 1024 };

/** Of one question to `extend`. */
export const mostOwners = 1000;

/** The room already asks again after 5 s. An answer that comes after these 10 s helps nobody. */
export const patience = { answerMs: 10_000 };

/**
 * When so many writes have waited this long for a standby, Postgres refuses every other write of the
 * journal. Nothing but the standby ends such a write, and each one keeps a connection of the server.
 * A read without a claim that waits for a standby (J12) counts too, for the same reason.
 */
export const lateWrites = { most: 10, afterMs: 1000 };
