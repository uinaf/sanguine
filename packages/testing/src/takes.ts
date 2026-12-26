import { setTimeout as sleep } from "node:timers/promises";

import type { Claim, ClaimingJournal, Owner, Why } from "@sanguine.build/journal";

import { againMs, takeMs } from "./budget.ts";

const owners = new Map<string, Owner>();
let attempts = 0;

/**
 * Takes the canvas for a new owner, also while another claim lives (O9): as its owner, or as for a
 * Stop. When a Stop of another process is not stored yet, it waits (O10).
 */
export async function takes(journal: ClaimingJournal, canvas: string): Promise<Claim> {
  const deadline = performance.now() + takeMs;
  let why: Why | undefined;

  for (;;) {
    const attempt = `test ${process.pid} ${(attempts += 1)}`;
    const asked = await journal.claim(canvas, "a test", attempt, why);

    if (asked.tag === "claimed") {
      const { history, fence, head, earlier, wasFree } = asked;

      owners.set(attempt, { canvas, history, fence });

      return { history, fence, head, earlier, wasFree };
    }

    if (performance.now() > deadline) {
      throw new Error(`"${canvas}" is still held with the attempt "${asked.attempt}"`);
    }

    if (why !== undefined) {
      await sleep(againMs);
    }

    const owner = owners.get(asked.attempt);

    why = owner === undefined ? { tag: "stop" } : { tag: "again", owner };
  }
}
