import type { ClaimingJournal, Owner } from "@sanguine.build/journal";
import type { Claims, Kept } from "@sanguine.build/room";

import { provenMs } from "./budget.ts";

type Parts = {
  readonly journal: Pick<ClaimingJournal, "claim" | "renew">;
  readonly now: () => number;
  readonly newId: () => string;
};

/**
 * The object itself is the claim (O6), so nothing here plans a wake. Only a write that the disk has
 * proves that this instance is still the object: a claim, a save, or `renew`. Before a page sees
 * something, the last proof is younger than `provenMs`, counted from the question.
 */
export function keepWithObject({ journal, now, newId }: Parts): Claims {
  function keep(owner: Owner, first: number): Kept {
    const lost = new AbortController();
    let proven = first;
    let asking: Promise<boolean> | undefined;

    const isProven = (): boolean => {
      const age = now() - proven;

      return age >= 0 && age < provenMs;
    };

    async function prove(): Promise<boolean> {
      while (!isProven()) {
        const asked = now();
        const answer = await journal.renew(owner).catch(() => "lost" as const);

        if (answer === "lost") {
          lost.abort();

          return false;
        }

        proven = asked;
      }

      return true;
    }

    return {
      lost: lost.signal,
      mayShow: () => {
        if (lost.signal.aborted) {
          return Promise.resolve(false);
        }

        if (isProven()) {
          return true;
        }

        asking ??= prove().finally(() => {
          asking = undefined;
        });

        return asking;
      },
      leftMs: () => (lost.signal.aborted ? 0 : provenMs - (now() - proven)),
      agentsWaitMs: () => 0,
      steady: now,
      extending: () => {
        const asked = now();

        return () => {
          proven = asked;
        };
      },
      end: async () => {},
    };
  }

  return {
    open: async (canvas) => {
      const asked = now();
      let answer = await journal.claim(canvas, "", newId());

      if (answer.tag === "held") {
        const before = await journal.claim(canvas, "", answer.attempt);

        if (before.tag === "claimed") {
          const owner = { canvas, history: before.history, fence: before.fence };

          answer = await journal.claim(canvas, "", newId(), { tag: "again", owner });
        }
      }

      if (answer.tag === "held") {
        throw new Error(`another call in this object claims the canvas "${canvas}"`);
      }

      const { history, fence, head, earlier, wasFree } = answer;

      return {
        claim: { history, fence, head, earlier, wasFree },
        kept: keep({ canvas, history, fence }, asked),
      };
    },
    stop: async () => {},
  };
}
