export const rowBytes = 1024;

/** A part of a log ends with the entry that reaches this size. */
export const partBytes = 1024 * 1024;

/** Of one name. A row of an index in Postgres takes about 2,700 bytes, and four names fit in it. */
export const nameBytes = 512;

/** The room asks again after 5 s, so an answer that comes later than this helps nobody. */
export const patience = { answerMs: 10_000 };
