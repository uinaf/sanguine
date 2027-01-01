/**
 * The seeds that every `verify` runs, together with the fixed cases. Every listed case occurs in
 * them, and each deliberate break of the core that names `guard.ts` fails in at least one of them.
 */
export const verifyRange = { seed: 3500, sequences: 30 } as const;
