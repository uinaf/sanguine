import { setTimeout as sleep } from "node:timers/promises";

/** Waits for work that goes on also when nobody waits for it any more. */
export async function isDoneWithin(ms: number, work: Promise<unknown>): Promise<boolean> {
  const waited = new AbortController();

  try {
    return await Promise.race([
      work.then(() => true),
      sleep(ms, false, { signal: waited.signal }).catch(() => false),
    ]);
  } finally {
    waited.abort();
  }
}
