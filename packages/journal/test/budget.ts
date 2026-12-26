/** How long a test waits for a server, a lock or another process, and how often it looks. */
export const patience = { startMs: 60_000, stopMs: 60_000, lockMs: 30_000, betweenMs: 10 };

/** For each pool of a test. The journal reports a pool without them, or one that ends later. */
export const poolTimes = { connectionTimeoutMillis: 30_000, statement_timeout: 9000 };

/** Far below the 60 seconds after which Postgres itself ends a connection that never logged in. */
export const soonMs = 20_000;
