/** Where a process is when somebody kills it. */
export const steps = [
  "before the lock",
  "with the lock",
  "after the entries",
  "after the commit",
] as const;

export type Step = (typeof steps)[number];
