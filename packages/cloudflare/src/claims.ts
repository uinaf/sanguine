import type { ClaimingJournal, Owner } from "@sanguine.build/journal";
import type { Claims, Kept } from "@sanguine.build/room";

import { marginMs, provenMs } from "./budget.ts";
import type { ObjectState } from "./platform.ts";

const holdsKey = "holds";

type Parts = {
  readonly storage: Pick<ObjectState["storage"], "get" | "put">;
  readonly journal: Pick<ClaimingJournal, "claim" | "renew">;
  readonly now: () => number;
  readonly newId: () => string;
};

/**
 * The object itself is the claim (O6), so nothing here plans a wake. Only a write that the disk has
 * proves that this instance is still the object: a claim, a save, or `renew`. Before a page sees
 * something, the last proof is younger than `provenMs`, counted from the question.
 *
 * Before a hold, the object stores until when one can exist (H5), and no hold goes past that moment.
 */
export function keepWithObject({ journal, storage, now, newId }: Parts): Claims {
  function keep(owner: Owner, first: number, waitMs: number): Kept {
    const lost = new AbortController();
    const began = now();
    let proven = first;
    let stored = -Infinity;
    let asking: Promise<boolean> | undefined;
    let storing: Promise<boolean> | undefined;

    async function askJournal(): Promise<"held" | "lost"> {
      const answer = await journal.renew(owner).catch(() => "lost" as const);

      if (answer === "lost") {
        lost.abort();
      }

      return answer;
    }

    const coversHold = (ms: number): boolean => {
      const age = now() - stored;

      return age >= 0 && age + ms <= provenMs;
    };

    async function store(ms: number): Promise<boolean> {
      const asked = now();

      try {
        await storage.put(holdsKey, String(asked + provenMs));
      } catch {
        lost.abort();
      }

      if (lost.signal.aborted || (await askJournal()) === "lost") {
        return false;
      }

      [proven, stored] = [Math.max(proven, asked), asked];

      return coversHold(ms);
    }

    const isProven = (): boolean => {
      const age = now() - proven;

      return age >= 0 && age < provenMs;
    };

    async function prove(): Promise<boolean> {
      while (!isProven()) {
        const asked = now();

        if ((await askJournal()) === "lost") {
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
      agentsWaitMs: () => Math.min(waitMs, Math.max(0, began + waitMs - now())),
      mayHold: (ms) => {
        if (lost.signal.aborted) {
          return Promise.resolve(false);
        }

        if (coversHold(ms)) {
          return true;
        }

        storing ??= store(ms).finally(() => {
          storing = undefined;
        });

        return storing;
      },
      marginMs,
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

  async function agentsWait(): Promise<number> {
    const until = await storage.get(holdsKey);
    const longest = provenMs + marginMs;

    if (until === undefined) {
      return 0;
    }

    const left = Number(until) + marginMs - now();

    return Number.isFinite(left) ? Math.min(longest, Math.max(0, left)) : longest;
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
        kept: keep({ canvas, history, fence }, asked, await agentsWait()),
      };
    },
    stop: async () => {},
  };
}
