const MiB = 1024 * 1024;

/**
 * What the thread of a check may take. A core with 10,000 objects needs 16 MiB. The heap holds one
 * page of the log or one part at a time, and the code.
 */
export const threadLimits = {
  coreBytes: 256 * MiB,
  heapMiB: 64,
  /** For one answer, of a page of 1 MiB at most. The start of the thread counts for the first one. */
  answerMs: 30_000,
};

/** After so many failed attempts the check gives up, and the operator has to hear of it. */
export const attempts = { most: 3, betweenMs: 1000 };
