import type { Claim, ClaimingJournal, Held, Owner, Why } from "@sanguine.build/journal";

import { claims as times, clockMarginMs } from "./budget.ts";
import { type Clock, withOwnSignals } from "./clock.ts";
import { answerTo } from "./commit.ts";

/** How a room keeps the claim of its canvas. It has no timer of its own, and never counts seconds. */
export interface Kept {
  /**
   * Whether other people may still see what the room sends (O3). Ask right before each message, and
   * never keep the answer: a process can stand still in between. Without `true` the room is quiet
   * until the promise ends. `false` means that somebody else has the canvas.
   */
  readonly mayShow: () => true | Promise<boolean>;
  /** How long the claim is still sure. 0 or less when it is not. No hold lasts longer (H3). */
  readonly leftMs: () => number;
  /**
   * How long agents and undo still wait, because an owner before this one may have given a person a
   * hold (H5). 0 when they need not. The host knows it, because only the host can tell what a start is.
   */
  readonly agentsWaitMs: () => number;
  /** S3. Hosts without a timer claim wait after every start. */
  readonly removalWaitMs?: () => number;
  /**
   * Whether the next owner will know of a hold that begins now and lasts so long (H5). The room asks
   * before each grant and each renewal. After a promise with `true` it asks again.
   */
  readonly mayHold: (ms: number) => true | Promise<boolean>;
  /** So much earlier than the room, a page stops believing in its hold (H6). */
  readonly marginMs: number;
  /** Milliseconds with which the room counts its holds. They never go back where the host has such a clock. */
  readonly steady: () => number;
  /** Call it before a commit, and what it returns when the journal has `stored` that. */
  readonly extending: () => () => void;
  /** Ends when somebody else has the canvas. */
  readonly lost: AbortSignal;
  /**
   * After `give back`, nobody waits for this claim. After `give back with holds`, the next server claims
   * at once too, but its agents and undo wait (H5). After `reopen`, a next room of this server does not
   * wait (O9, case 1), but others do. After `leave`, everybody waits until it runs out.
   */
  readonly end: (how: "give back" | "give back with holds" | "reopen" | "leave") => Promise<void>;
}

export interface Claims {
  /** Waits while another server has the canvas. It fails when that takes too long, or after `stopped`. */
  readonly open: (
    canvas: string,
    stopped: AbortSignal,
    forStop?: boolean,
  ) => Promise<{ readonly claim: Claim; readonly kept: Kept }>;
  /**
   * The end of a planned stop, after the rooms. It gives back what no room gave back: a canvas whose
   * room ended just before, or one that is still opening. Nobody knows here if a hold is left, so none
   * of these is free.
   */
  readonly stop: () => Promise<void>;
}

export type TimerHost = {
  readonly journal: Pick<ClaimingJournal, "claim" | "extend" | "giveBack">;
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
  const { journal, steady, address, mayLiveAt, newId } = host;

  if (address === "") {
    throw new Error(
      "a server needs an address, or the next one cannot tell that agents have to wait",
    );
  }

  const clock = withOwnSignals(host.clock);
  const kept = new Set<Keeping>();
  const left = new Map<string, { readonly owner: Owner; readonly at: Moment }>();
  const forever = new AbortController().signal;
  let isTicking = false;
  let pause = new AbortController();
  let flying = 0;

  const now = (): Moment => ({ wall: clock.now(), steady: steady() });

  const since = (then: Moment): number => Math.max(clock.now() - then.wall, steady() - then.steady);

  async function extend(each: ReadonlyArray<Keeping>): Promise<void> {
    const asked = now();

    const ask = async (): Promise<void> => {
      const answers = await journal.extend(each.map(({ owner }) => owner));

      for (const [index, keeping] of each.entries()) {
        const answer = answers[index];

        if (answer === "held") {
          keeping.extended(asked);
        } else if (answer === "lost") {
          keeping.lose();
        }
      }
    };

    flying += 1;
    await answerTo(ask, clock, forever);
    flying -= 1;
  }

  async function tick(): Promise<void> {
    if (isTicking) {
      return;
    }

    isTicking = true;

    while (kept.size + left.size > 0) {
      pause = new AbortController();
      await clock.sleep(times.everyMs, pause.signal);

      for (const [canvas, { at }] of left) {
        if (since(at) >= times.lastsMs) {
          left.delete(canvas);
        }
      }

      const all = [...kept];

      for (let at = 0; at < all.length && flying < times.flying; at += times.most) {
        void extend(all.slice(at, at + times.most));
      }
    }

    isTicking = false;
  }

  function drop(keeping: Keeping): void {
    kept.delete(keeping);

    if (kept.size + left.size === 0) {
      pause.abort();
    }
  }

  function remember(owner: Owner): void {
    left.set(owner.canvas, { owner, at: now() });
    void tick();
  }

  function keep(owner: Owner, first: Moment, agentsFrom: number): Kept {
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
        drop(keeping);
        lost.abort();
        settle(false);
      },
    };

    const agentsWaitMs = (): number => Math.max(0, agentsFrom - steady());

    kept.add(keeping);
    void tick();

    return {
      ...{ lost: lost.signal, steady },
      leftMs: () => (lost.signal.aborted ? 0 : times.lastsMs - since(last)),
      agentsWaitMs,
      removalWaitMs: agentsWaitMs,
      mayHold: () => true,
      marginMs: clockMarginMs,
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
        drop(keeping);
        settle(false);

        if (how === "reopen" && !lost.signal.aborted) {
          remember(owner);
        } else if (how !== "reopen" && how !== "leave" && !lost.signal.aborted) {
          const isFree = how === "give back" && agentsWaitMs() === 0;

          await answerTo(() => journal.giveBack(owner, isFree), clock, forever);
        }
      },
    };
  }

  async function open(
    canvas: string,
    stopped: AbortSignal,
    forStop = false,
  ): Promise<{ claim: Claim; kept: Kept }> {
    const began = now();
    const before = left.get(canvas)?.owner;
    const mine = new Set<string>();
    const found = Promise.withResolvers<{ claim: Claim; asked: Moment; heard: number }>();
    let state: "searching" | "found" | "gave up" = "searching";
    let attempt = newId();
    let why: Why | undefined = before && { tag: "again", owner: before };
    let problem: unknown;
    let heard = Promise.withResolvers<Held>();

    const ask = async (): Promise<Held | "claimed" | undefined> => {
      const asked = now();

      mine.add(attempt);

      try {
        const answer = await journal.claim(
          canvas,
          address,
          attempt,
          forStop ? { tag: "stop" } : why,
        );

        if (answer.tag === "held") {
          heard.resolve(answer);

          return answer;
        }

        const { history, fence, head, earlier, wasFree } = answer;

        if (state === "gave up") {
          await journal.giveBack({ canvas, history, fence }, wasFree);
        } else {
          state = "found";
          found.resolve({
            claim: { history, fence, head, earlier, wasFree },
            asked,
            heard: steady(),
          });
        }

        return "claimed";
      } catch (error) {
        problem = error;

        return undefined;
      }
    };

    const search = async (): Promise<void> => {
      while (state === "searching") {
        if (stopped.aborted) {
          state = "gave up";
          throw new Error("the server is closed");
        }

        const { promise: late } = heard;
        const answer = await answerTo(() => Promise.race([ask(), late]), clock, stopped);

        heard = Promise.withResolvers();

        if (state !== "searching" || answer === "claimed") {
          return;
        }

        if (stopped.aborted) {
          continue;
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

        await clock.sleep(times.askMs, stopped);
      }
    };

    const {
      claim,
      asked,
      heard: heardAt,
    } = await Promise.race([found.promise, search().then(() => found.promise)]);

    left.delete(canvas);

    const owner = { canvas, history: claim.history, fence: claim.fence };

    const agentsFrom = claim.wasFree ? heardAt : heardAt + times.lastsMs + clockMarginMs;

    return { claim, kept: keep(owner, asked, agentsFrom) };
  }

  async function stop(): Promise<void> {
    const owners = [...left.values(), ...kept].map(({ owner }) => owner);

    left.clear();
    kept.clear();
    pause.abort();
    await Promise.all(
      owners.map((owner) => answerTo(() => journal.giveBack(owner, false), clock, forever)),
    );
  }

  return { open, stop };
}

const gone: Why = { tag: "no_owner_there" };
