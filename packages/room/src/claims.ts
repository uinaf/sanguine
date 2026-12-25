import type { Claim, ClaimingJournal, Held, Owner, Why } from "@sanguine.build/journal";

import { claims as times, patience } from "./budget.ts";
import type { Clock } from "./clock.ts";

/** How a room keeps the claim of its canvas. It has no timer of its own, and never counts seconds. */
export interface Kept {
  /**
   * Whether other people may still see what the room sends (O3). Ask right before each message, and
   * never keep the answer: a process can stand still in between. Without `true` the room is quiet
   * until the promise ends. `false` means that somebody else has the canvas.
   */
  readonly mayShow: () => true | Promise<boolean>;
  /** Call it before a commit, and what it returns when the journal has `stored` that. */
  readonly extending: () => () => void;
  /** Ends when somebody else has the canvas. */
  readonly lost: AbortSignal;
  /** After `give back`, the next server need not wait. */
  readonly end: (how: "give back" | "leave") => Promise<void>;
}

export interface Claims {
  /** Waits while another server has the canvas, and fails when that takes too long. */
  readonly open: (canvas: string) => Promise<{ readonly claim: Claim; readonly kept: Kept }>;
}

export type TimerHost = {
  readonly journal: Pick<ClaimingJournal, "claimFor" | "extend" | "giveBack">;
  readonly clock: Clock;
  /** Milliseconds that never go back, such as `performance.now()`. They may stop while a computer sleeps. */
  readonly steady: () => number;
  /** Where the other servers find this one. */
  readonly address: string;
  /** Whether an owner may still live at this address. Without proof, it may. */
  readonly mayLiveAt: (address: string) => boolean;
  readonly newId: () => string;
};

type Moment = { readonly wall: number; readonly steady: number };

type Keeping = {
  readonly owner: Owner;
  readonly extended: (asked: Moment) => void;
  readonly lose: () => void;
};

/** For a server whose processes stay awake: one timer extends the claims of all its canvases (O2). */
export function keepWithTimer(host: TimerHost): Claims {
  const { journal, clock, steady, address, mayLiveAt, newId } = host;
  const kept = new Set<Keeping>();
  const forever = new AbortController().signal;
  let isTicking = false;
  let flying = 0;

  const now = (): Moment => ({ wall: clock.now(), steady: steady() });

  const since = (then: Moment): number =>
    Math.max(clock.now() - then.wall, steady() - then.steady);

  async function extend(each: ReadonlyArray<Keeping>): Promise<void> {
    const asked = now();

    flying += 1;

    try {
      const answers = await journal.extend(each.map(({ owner }) => owner));

      for (const [index, keeping] of each.entries()) {
        const answer = answers[index];

        if (answer === "held") {
          keeping.extended(asked);
        } else if (answer === "lost") {
          keeping.lose();
        }
      }
    } catch {
      // No answer proves nothing. The claims run out by themselves.
    } finally {
      flying -= 1;
    }
  }

  async function tick(): Promise<void> {
    if (isTicking) {
      return;
    }

    isTicking = true;

    while (kept.size > 0) {
      await clock.sleep(times.everyMs, forever);

      const all = [...kept];

      for (let at = 0; at < all.length && flying < times.flying; at += times.most) {
        void extend(all.slice(at, at + times.most));
      }
    }

    isTicking = false;
  }

  async function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
    const over = new AbortController();

    const late = async (): Promise<undefined> => {
      await clock.sleep(ms, over.signal);
    };

    try {
      return await Promise.race([work.catch(() => undefined), late()]);
    } finally {
      over.abort();
    }
  }

  function keep(owner: Owner, first: Moment): Kept {
    const lost = new AbortController();
    let last = first;
    let again: PromiseWithResolvers<boolean> | undefined;

    const isLive = (): boolean => since(last) < times.lastsMs;

    const settle = (mayShow: boolean): void => {
      again?.resolve(mayShow);
      again = undefined;
    };

    const keeping: Keeping = {
      owner,
      extended: (asked) => {
        last = since(asked) < since(last) ? asked : last;

        if (isLive()) {
          settle(true);
        }
      },
      lose: () => {
        kept.delete(keeping);
        lost.abort();
        settle(false);
      },
    };

    kept.add(keeping);
    void tick();

    return {
      lost: lost.signal,
      mayShow: () => {
        if (lost.signal.aborted) {
          return Promise.resolve(false);
        }

        if (isLive()) {
          return true;
        }

        again ??= Promise.withResolvers<boolean>();

        return again.promise;
      },
      extending: () => {
        const asked = now();

        return () => {
          keeping.extended(asked);
        };
      },
      end: async (how) => {
        kept.delete(keeping);
        settle(false);

        if (how === "give back" && !lost.signal.aborted) {
          await within(journal.giveBack(owner), patience.answerMs);
        }
      },
    };
  }

  /**
   * A claim can succeed while its answer is lost or late (O11). So every answer to one of its own
   * questions counts, and `claimed` counts more than `held`.
   */
  async function open(canvas: string): Promise<{ claim: Claim; kept: Kept }> {
    const began = now();
    const mine = new Set<string>();
    const found = Promise.withResolvers<{ claim: Claim; asked: Moment }>();
    let state: "searching" | "found" | "gave up" = "searching";
    let attempt = newId();
    let why: Why | undefined;
    let problem: unknown;

    const ask = async (): Promise<Held | "claimed" | undefined> => {
      const asked = now();

      mine.add(attempt);

      try {
        const answer = await journal.claimFor(canvas, address, attempt, why);

        if (answer.tag === "held") {
          return answer;
        }

        const { history, fence, head, earlier } = answer;

        if (state === "gave up") {
          await journal.giveBack({ canvas, history, fence });
        } else {
          state = "found";
          found.resolve({ claim: { history, fence, head, earlier }, asked });
        }

        return "claimed";
      } catch (error) {
        problem = error;

        return undefined;
      }
    };

    const search = async (): Promise<void> => {
      while (state === "searching") {
        const answer = await within(ask(), patience.answerMs);

        if (state !== "searching" || answer === "claimed") {
          return;
        }

        if (since(began) >= times.openMs) {
          state = "gave up";

          throw answer === undefined
            ? new Error(`nobody answers who has the canvas "${canvas}"`, { cause: problem })
            : new Error(`another server has the canvas "${canvas}": ${answer.address}`);
        }

        if (answer !== undefined) {
          const isMine = answer.attempt !== attempt && mine.has(answer.attempt);

          attempt = isMine ? answer.attempt : newId();
          why = answer.address === "" || mayLiveAt(answer.address) ? undefined : gone;

          if (isMine) {
            continue;
          }
        }

        await clock.sleep(times.askMs, forever);
      }
    };

    const { claim, asked } = await Promise.race([
      found.promise,
      search().then(() => found.promise),
    ]);

    const owner = { canvas, history: claim.history, fence: claim.fence };

    return { claim, kept: keep(owner, asked) };
  }

  return { open };
}

const gone: Why = { tag: "no_owner_there" };
