import { renewal } from "./limits.ts";
import { may, type Operation } from "./may.ts";
import { type NoPass, type Pass, readPassOfAnyHistory } from "./pass.ts";
import type { Secrets } from "./token.ts";

export type Clock = {
  /** Milliseconds since 1970 in UTC. It may jump. */
  readonly now: () => number;
  /** Ends early when `stopped` does. */
  readonly sleep: (ms: number, stopped: AbortSignal) => Promise<void>;
};

/** For the operator. The page only hears that a new pass is needed. */
export type WhyEnded = NoPass | "outdated" | "ahead" | "somebody_else" | "two_at_once" | "agent";

/** What only an open canvas knows. */
export type OpenCanvas = {
  readonly history: string;
  /** Of the last entry that is stored. */
  readonly position: () => number;
};

export type HoldOptions = {
  readonly at: { readonly secrets: Secrets; readonly canvas: string };
  readonly clock: Clock;
  /**
   * With `false`, nobody waits for the end of a pass, so a host that sleeps is not woken. Nothing is
   * allowed after the end in either case, but a quiet connection then stays open until something looks.
   */
  readonly watches: boolean;
  /** With `true`, no pass of an agent is good here. */
  readonly refusesAgents?: boolean;
  /** The position of the last entry that ended passes like this one, or 0. */
  readonly endedAt: (pass: Pass) => number;
  /** Asks the page for a new pass. Once for each pass. */
  readonly ask: () => void;
  /** Once, and nothing is allowed from then on. The work of the page stays open. */
  readonly end: (why: WhyEnded) => void;
  readonly report: (error: Error) => void;
};

/** The pass of one connection. */
export interface HeldPass {
  /** `undefined` when the pass is not taken, and then `end` was called or the connection is gone. */
  readonly take: (signed: string) => Promise<Pass | undefined>;
  /**
   * The canvas is open now. It checks what was not known before, and then again for each new pass.
   * `false` when the pass does not fit, and then `end` was called.
   */
  readonly enter: (canvas: OpenCanvas) => boolean;
  /**
   * Ask it before every message in both directions. It is the same as `may("read")`, but it only compares
   * the current end position and the next timer. Call `look` to close a quiet connection at once.
   */
  readonly isGood: (now: number) => boolean;
  /** Ask it for every operation. */
  readonly may: (operation: Operation) => "yes" | "not_allowed" | "pass_needed";
  /** Snapshot of the same accepted pass, including a position of zero. */
  readonly current: () => Pick<Pass, "can" | "position" | "endsAt"> | undefined;
  /** Checks everything again. Call it after an entry that ends passes, for each connection. */
  readonly look: () => void;
  /** The connection is gone. */
  readonly leave: () => void;
}

type State =
  | { readonly tag: "empty" }
  | {
      readonly tag: "held";
      readonly pass: Pass;
      readonly askAt: number;
      readonly hasAsked: boolean;
      readonly replaced: AbortController;
    }
  | { readonly tag: "ended" };

const isSame = (one: Pass, other: Pass): boolean =>
  one.person.id === other.person.id && one.agent?.id === other.agent?.id;

/**
 * While a new pass is read, the old one counts. A new pass that is not good ends the connection, also
 * when the old one is: whoever signs may have wanted to take a permission away.
 */
export function holdPass(options: HoldOptions): HeldPass {
  const { at, clock, watches, refusesAgents = false, endedAt, ask, end, report } = options;
  let state: State = { tag: "empty" };
  let open: OpenCanvas | undefined;
  let isReading = false;
  let quietUntil = -Infinity;

  function stop(): boolean {
    if (state.tag === "ended") {
      return false;
    }

    if (state.tag === "held") {
      state.replaced.abort();
    }

    state = { tag: "ended" };
    quietUntil = -Infinity;

    return true;
  }

  function call(callback: () => void): void {
    try {
      callback();
    } catch (cause) {
      report(new Error("what the server does with a pass failed", { cause }));
    }
  }

  function finish(why: WhyEnded): undefined {
    if (stop()) {
      call(() => {
        end(why);
      });
    }
  }

  const answer = (pass: Pass, operation: Operation) =>
    may(pass, operation, { now: clock.now(), position: endedAt(pass) });

  async function sleepUntil(time: number, stopped: AbortSignal): Promise<void> {
    for (let left = time - clock.now(); left > 0 && !stopped.aborted; left = time - clock.now()) {
      await clock.sleep(left, stopped);
    }
  }

  async function watch(askAt: number, { endsAt }: Pass, replaced: AbortSignal): Promise<void> {
    for (const time of [askAt, endsAt]) {
      await sleepUntil(time, replaced);

      if (!replaced.aborted) {
        look();
      }
    }
  }

  function whyOver(pass: Pass): WhyEnded | undefined {
    if (refusesAgents && pass.agent !== undefined) {
      return "agent";
    }

    if (answer(pass, "join") !== "yes") {
      return clock.now() >= pass.endsAt ? "ended" : "outdated";
    }

    if (open !== undefined && pass.history !== open.history) {
      return "other_history";
    }

    return open !== undefined && pass.position > open.position() ? "ahead" : undefined;
  }

  function look(): void {
    if (state.tag !== "held") {
      return;
    }

    const why = whyOver(state.pass);

    if (why !== undefined) {
      finish(why);

      return;
    }

    const isDue = !state.hasAsked && clock.now() >= state.askAt;

    state = { ...state, hasAsked: state.hasAsked || isDue };
    quietUntil = state.hasAsked ? state.pass.endsAt : state.askAt;

    if (isDue) {
      call(ask);
    }
  }

  function replace(pass: Pass): Pass | undefined {
    if (state.tag === "ended") {
      return undefined;
    }

    const why = state.tag === "held" && !isSame(state.pass, pass) ? "somebody_else" : whyOver(pass);

    if (why !== undefined) {
      return finish(why);
    }

    if (state.tag === "held") {
      state.replaced.abort();
    }

    const replaced = new AbortController();

    const left = pass.endsAt - clock.now();
    const askAt = pass.endsAt - Math.min(renewal.askBefore * 1000, left / 2);

    state = { tag: "held", pass, askAt, hasAsked: false, replaced };
    quietUntil = -Infinity;

    if (!watches) {
      return pass;
    }

    watch(askAt, pass, replaced.signal).catch((cause: unknown) => {
      if (replaced.signal.aborted) {
        return;
      }

      report(new Error("nobody watches the end of a pass, so its connection ends", { cause }));
      finish("ended");
    });

    return pass;
  }

  return {
    take: async (signed) => {
      if (isReading) {
        return finish("two_at_once");
      }

      isReading = true;

      try {
        const read = await readPassOfAnyHistory(signed, { ...at, now: clock.now() });

        return read.tag === "pass" ? replace(read.pass) : finish(read.why);
      } finally {
        isReading = false;
      }
    },
    enter: (canvas) => {
      open = canvas;
      look();

      return state.tag === "held";
    },
    isGood: (now) => {
      if (now < quietUntil && state.tag === "held" && state.pass.position >= endedAt(state.pass)) {
        return true;
      }

      look();

      return state.tag === "held";
    },
    may: (operation) => {
      look();

      return state.tag === "held" ? answer(state.pass, operation) : "pass_needed";
    },
    current: () => {
      if (state.tag !== "held") {
        return undefined;
      }

      const { can, position, endsAt } = state.pass;

      return { can, position, endsAt };
    },
    look,
    leave: stop,
  };
}

/** Says each reason at once, and then again only after a while. */
export function tellSeldom<Reason extends string>(
  { now }: Pick<Clock, "now">,
  tell: (reason: Reason) => void,
): (reason: Reason) => void {
  const told = new Map<Reason, number>();

  return (reason) => {
    const last = told.get(reason);
    const isRecent = last !== undefined && Math.abs(now() - last) < renewal.tellAgain * 1000;

    if (!isRecent) {
      told.set(reason, now());
      tell(reason);
    }
  };
}
