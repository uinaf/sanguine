import { nonEmpty, nullable, number, object, parse, pipe, safeParse, string } from "valibot";

import { asking, returning } from "./budget.ts";
import type { Clock } from "./client.ts";
import { withOwnSignals } from "./clock.ts";

/** Asks the backend of the app for a signed pass. `null`: this person has no access any more. */
export type GetPass = () => Promise<string | null>;

/**
 * Lets the tabs of one origin ask one after the other, and tells them how long to wait. It only saves
 * calls: a tab that hears nothing asks alone. No pass goes this way, because two tabs can belong to two
 * people.
 */
export type Turns = {
  /** Resolves with the end of the turn. Without a turn it waits until `stopped`. */
  readonly take: (stopped: AbortSignal) => Promise<() => void>;
  /** 0 when the backend answers again. */
  readonly tell: (pauseMs: number) => void;
  readonly hear: (listener: (pauseMs: number) => void) => void;
  readonly close: () => void;
};

/** One answer of the backend. The same text can come twice, and then it is another grant. */
export type Grant = { readonly pass: string };

export type Passes = {
  /** A pass that a new connection can use now. */
  readonly held: () => Grant | undefined;
  /** Waits for a pass. Nothing when this person has no access, or when the page is closed. */
  readonly next: () => Promise<Grant | undefined>;
  /** Waits for a newer pass than this one, which ends soon. */
  readonly renew: (used: Grant) => Promise<Grant | undefined>;
  /** The server took this pass. */
  readonly taken: (used: Grant) => void;
  /** A connection that had a place broke. */
  readonly lost?: (used: Grant) => void;
  /** The server ended a connection because of this pass. */
  readonly refused: (used: Grant) => void;
  readonly state: () => "fine" | "away" | "no_access";
  /** Calls the listener when the state is another one. */
  readonly subscribe: (listener: () => void) => () => void;
  readonly close: () => void;
};

type Options = {
  readonly getPass: GetPass;
  readonly placeKeptMs?: number | undefined;
  readonly turns?: Turns | undefined;
  readonly clock: Clock;
  readonly random: () => number;
  readonly report: (problem: Error) => void;
};

const Claims = object({ exp: number(), iat: number() });
const Answer = nullable(pipe(string(), nonEmpty()));

function lifeOf({ pass }: Grant): number | undefined {
  try {
    const [, claims = ""] = pass.split(".");
    const text = atob(claims.replaceAll("-", "+").replaceAll("_", "/"));
    const { exp, iat } = parse(Claims, JSON.parse(text));

    return exp > iat ? (exp - iat) * 1000 : undefined;
  } catch {
    return undefined;
  }
}

class NoPass extends Error {
  override readonly name = "NoPass";
}

export function openPasses({ getPass, turns, random, report, ...options }: Options): Passes {
  const clock = withOwnSignals(options.clock);
  const stopped = new AbortController();
  const listeners = new Set<() => void>();
  let state: ReturnType<Passes["state"]> = "fine";
  let kept: { readonly grant: Grant; readonly over: AbortController } | undefined;
  let running: Promise<Grant | undefined> | undefined;
  let answered = Promise.withResolvers<string | null>();
  let pause: { readonly over: AbortController; readonly ends: Promise<void> } | undefined;
  let failures = 0;
  let refusals = 0;
  let hurry: { readonly mostMs: number; readonly over: AbortController } | undefined;
  let returningPage: AbortController | undefined;
  const judged = new WeakSet<Grant>();

  function become(now: typeof state): void {
    if (state !== now) {
      state = now;

      for (const listener of listeners) {
        listener();
      }
    }
  }

  function wait(ms: number): void {
    pause?.over.abort();

    const over = new AbortController();

    pause = { over, ends: clock.sleep(ms, AbortSignal.any([over.signal, stopped.signal])) };
  }

  const inTime = (ms: number): number => Math.min(ms, hurry?.mostMs ?? Infinity);

  function stopReturning(): void {
    returningPage?.abort();
    returningPage = undefined;
  }

  function lost(used: Grant): void {
    const { placeKeptMs } = options;

    if (returningPage || stopped.signal.aborted || state === "no_access") {
      return;
    }

    if (placeKeptMs === undefined || placeKeptMs <= 0 || !Number.isFinite(placeKeptMs)) {
      return;
    }

    if (kept && kept.grant !== used) {
      return;
    }

    drop();

    const over = new AbortController();
    const part = returning.from + random() * (returning.to - returning.from);

    returningPage = over;
    void clock.sleep(Math.min(placeKeptMs * part, asking.longestPauseMs), over.signal).then(() => {
      if (returningPage === over) {
        returningPage = undefined;

        if (running !== undefined) {
          pause?.over.abort();
        }
      }
    });
  }

  function stopHurry(): void {
    hurry?.over.abort();
    hurry = undefined;
  }

  async function hurryFor(leftMs: number): Promise<void> {
    stopHurry();

    const over = new AbortController();

    hurry = { mostMs: leftMs / 4, over };
    await clock.sleep(leftMs, AbortSignal.any([over.signal, stopped.signal]));

    if (!over.signal.aborted) {
      hurry = undefined;
    }
  }

  function drop(): void {
    kept?.over.abort();
    kept = undefined;
  }

  async function keep(grant: Grant): Promise<void> {
    const life = lifeOf(grant);

    drop();

    if (life === undefined) {
      return;
    }

    const over = new AbortController();

    kept = { grant, over };
    await clock.sleep(life / 2, AbortSignal.any([over.signal, stopped.signal]));

    if (!over.signal.aborted) {
      kept = undefined;
    }
  }

  function fail(cause?: unknown): void {
    failures += 1;
    become("away");

    const times = failures + Math.max(0, refusals - 2);
    const longest = Math.min(asking.longestPauseMs, asking.firstPauseMs * 2 ** (times - 1));
    const pauseMs = longest * (0.5 + random() / 2);

    wait(inTime(pauseMs));
    turns?.tell(pauseMs);

    if (times === 1) {
      report(new NoPass("the app gives no pass now, so the page asks again", { cause }));
    }
  }

  async function atMost<T>(ms: number, work: () => Promise<T>, until: AbortSignal) {
    const over = new AbortController();
    const signal = AbortSignal.any([over.signal, until]);
    const late = clock.sleep(ms, signal).then(() => "late" as const);

    try {
      return await Promise.race([work(), late]);
    } finally {
      over.abort();
    }
  }

  async function takeTurn(until: AbortSignal): Promise<() => void> {
    if (turns === undefined) {
      return () => {};
    }

    const over = new AbortController();
    const turn = turns.take(AbortSignal.any([over.signal, until]));
    const got = await atMost(asking.turnMs, () => turn, until);

    if (got === "late") {
      over.abort();
      void turn.then((end) => {
        end();
      });

      return () => {};
    }

    return got;
  }

  async function call(): Promise<string | null> {
    const { resolve } = answered;
    const { output, success } = safeParse(Answer, await getPass());

    if (!success) {
      throw new NoPass("getPass has to give a text or null");
    }

    resolve(output);

    return output;
  }

  async function askOnce(over: AbortSignal): Promise<void> {
    const before = pause;
    const end = await takeTurn(over);

    if (pause !== before || over.aborted) {
      end();

      return;
    }

    let hasFailed = false;

    const failed = (cause: unknown) => {
      if (!over.aborted) {
        hasFailed = true;
        fail(cause);
      }
    };

    try {
      if ((await atMost(asking.answerMs, call, over)) === "late") {
        failed(new NoPass(`getPass did not answer in ${asking.answerMs / 1000} seconds`));
      }
    } catch (error) {
      failed(error);
    }

    if (hasFailed) {
      void clock.sleep(asking.tellMs, stopped.signal).then(end);
    } else {
      end();
    }
  }

  async function run(): Promise<Grant | undefined> {
    const round = new AbortController();
    const over = AbortSignal.any([round.signal, stopped.signal]);
    let got: string | null | undefined;

    answered = Promise.withResolvers();
    void answered.promise.then((pass) => {
      got = pass;
      round.abort();
      pause?.over.abort();
    });

    while (!over.aborted) {
      const waited = pause;

      await waited?.ends;

      if (pause === waited && !over.aborted) {
        await askOnce(over);
      }
    }

    running = undefined;
    stopHurry();

    if (got === undefined || stopped.signal.aborted) {
      return undefined;
    }

    if (got === null) {
      stopReturning();
      drop();
      become("no_access");

      return undefined;
    }

    if (pause !== undefined) {
      turns?.tell(0);
    }

    failures = 0;
    pause = undefined;

    const grant = { pass: got };

    void keep(grant);
    become("fine");

    return grant;
  }

  function ask(): Promise<Grant | undefined> {
    if (state === "no_access" || stopped.signal.aborted) {
      return Promise.resolve(undefined);
    }

    running ??= run();

    return running;
  }

  turns?.hear((pauseMs) => {
    if (pauseMs === 0) {
      pause?.over.abort();
    } else {
      wait(inTime(Math.min(pauseMs, asking.longestPauseMs)));
    }
  });

  return {
    lost,
    held: () => kept?.grant,
    next: () => (kept === undefined ? ask() : Promise.resolve(kept.grant)),
    renew: (used) => {
      if (kept !== undefined && kept.grant !== used) {
        return Promise.resolve(kept.grant);
      }

      drop();

      void hurryFor(Math.min(asking.warnedMs, (lifeOf(used) ?? 0) / 2));

      if (pause !== undefined) {
        const { over } = pause;

        void clock
          .sleep(inTime(asking.longestPauseMs), AbortSignal.any([over.signal, stopped.signal]))
          .then(() => {
            over.abort();
          });
      }

      return ask();
    },
    taken: (used) => {
      if (!judged.has(used)) {
        stopReturning();
      }

      refusals = 0;
      judged.add(used);
    },
    refused: (used) => {
      if (kept?.grant === used) {
        drop();
      }

      if (judged.has(used)) {
        return;
      }

      judged.add(used);
      refusals += 1;

      if (refusals > 1) {
        fail(new NoPass("the server took none of the last passes of the app"));
      }
    },
    state: () => state,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    close: () => {
      stopReturning();
      stopped.abort();
      drop();
      turns?.close();
    },
  };
}
