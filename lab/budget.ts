export const busyMs = 5000;
export const writeBusyMs = 0;

/** A save or a standstill of the server that takes longer is written down for a failed test. */
export const slowMs = 1000;
export const looksEveryMs = 250;

export const agentPauseMs = 50;
export const agentWaitMs = 15_000;

/** For the pool of the lab on Postgres. The journal reports a pool without them. */
export const poolTimes = { connectionTimeoutMillis: 5000, statement_timeout: 8000 };
