import { setTimeout as sleep } from "node:timers/promises";

import { printed } from "@sanguine.build/access/inside";
import type { OpenCanvas } from "@sanguine.build/client/canvas";
import { historyOf, type LiveCanvas, startRun } from "@sanguine.build/client/inside";
import type { Clock } from "@sanguine.build/room";
import type { AnyCanvas } from "@sanguine.build/core/define";
import type { Sender } from "@sanguine.build/proto/v1";
import { parse, picklist } from "valibot";

import { outside, stopMs } from "../budget.ts";
import { endsWithin, systemClock } from "../host.ts";
import { newShortIds, type ShortIds } from "./short-ids.ts";
import { lastStop, nameRun, nameStop, runsOf, type Stop, type Who } from "./stops.ts";

export type Why =
  | "stopped"
  | "undone"
  | "read_only"
  | "finished"
  | "quiet"
  | "closing"
  | "restored";

/** `unknown`: calls that were sent, and nobody knows if they were saved. */
export type Tally = { saved: number; unknown: number; submitted?: number; waiting?: number };

export type Over = {
  readonly why: Why;
  readonly tally: Readonly<Tally>;
  readonly unconfirmed?: boolean;
};

/** One open run of an agent of another program. */
export type Work = Who & {
  readonly name: string;
  readonly definition: AnyCanvas;
  /** What the run reads here counts as seen by its agent. */
  readonly canvas: OpenCanvas<AnyCanvas>;
  /** What the server looks up here does not. */
  readonly live: LiveCanvas<AnyCanvas>;
  readonly nodes: ShortIds;
  /** The nodes that it made, by the names that it gave them. */
  readonly made: Map<string, string>;
  /** The names of new nodes in a call that nobody knows the end of. */
  readonly unsure: Set<string>;
  readonly tally: Tally;
  readonly suggestions: Map<string, string>;
  room?: AbortSignal;
  waiting?: () => { count: number } | { renewed: Promise<number> };
  readonly ending: AbortController;
  /** Forgets a refused edit, so that it takes no place. It never fails. */
  readonly drop: (id: string) => Promise<void>;
  readonly report: (problem: Error) => void;
  /** The one edit that has no answer yet. */
  saving: Promise<void> | undefined;
  sending: boolean;
  over: Why | undefined;
};

export const currentTally = ({ sending, tally }: Work): Tally =>
  sending ? { ...tally, unknown: tally.unknown + 1 } : tally;

export type Started =
  | { readonly tag: "started"; readonly work: Work }
  | { readonly tag: "stopped"; readonly stop: string }
  | { readonly tag: "too_many" | "late" }
  | { readonly tag: "failed"; readonly message: string };

type Parts = {
  readonly openCanvas: (canvas: AnyCanvas, sender: Sender) => Promise<LiveCanvas<AnyCanvas>>;
  readonly note: (line: string) => void;
  readonly report: (problem: Error) => void;
  readonly quietMs?: number;
  readonly startMs?: number;
  readonly clock?: Clock;
};

const waitQuiet = (clock: Clock, ms: number, signal: AbortSignal): Promise<boolean> =>
  (clock === systemClock
    ? sleep(ms, undefined, { signal, ref: false }).catch(() => {})
    : clock.sleep(ms, signal)
  ).then(() => !signal.aborted);

export interface OutsideRuns extends AsyncDisposable {
  readonly start: (
    canvas: AnyCanvas,
    asked: Who & { readonly task: string; readonly afterStop: string | undefined },
  ) => Promise<Started>;
  /** An open run of this person, or how it ended. Each call counts as a sign of life. */
  readonly find: (canvas: AnyCanvas, person: string, run: string) => Work | Over | undefined;
  /** False when the canvas does not say yet that the run has ended. */
  readonly finish: (work: Work) => Promise<boolean>;
}

const Reason = picklist(["stopped", "undone", "read_only", "restored"]);

type Kept = {
  readonly work: Work;
  readonly close: (why: Why) => Promise<boolean>;
  readonly wake: () => void;
};

const endOf = {
  finished: "finished",
  quiet: "failed",
  closing: "failed",
  read_only: "failed",
} as const;

const howOf = {
  ...{ stopped: "was stopped on the page", undone: "was undone", finished: "is done" },
  quiet: "was quiet for too long, so its work has ended",
  ...{ closing: "ends with the server", read_only: "ends, because the canvas can only be read" },
  restored: "ends, because the canvas was set back to an older version",
};

const keyOf = (canvas: AnyCanvas, run: string): string => JSON.stringify([canvas.name, run]);

/** The runs of agents that work in other programs, and ask for each step. */
export function openOutsideRuns({
  openCanvas,
  note,
  report,
  quietMs = outside.quietMs,
  startMs = outside.startMs,
  clock = systemClock,
}: Parts): OutsideRuns {
  const within = (ms: number, work: Promise<unknown>) => endsWithin(ms, work, clock);
  const open = new Map<string, Kept>();
  const closed = new Map<string, Over & { readonly person: string }>();
  const answered = new Set<string>();
  const starting = new Map<Promise<Started>, AbortController>();
  let isClosing = false;

  function remember(key: string, { person, tally }: Work, why: Why, unconfirmed: boolean): void {
    const [oldest] = closed.keys();

    if (closed.size >= outside.closed && oldest !== undefined) {
      closed.delete(oldest);
    }

    closed.set(key, { why, tally, person, unconfirmed });
  }

  function rememberAnswer(stop: string): void {
    const [oldest] = answered;

    if (answered.size >= outside.closed && oldest !== undefined) {
      answered.delete(oldest);
    }

    answered.add(stop);
  }

  function keep(work: Work, run: Awaited<ReturnType<typeof startRun<AnyCanvas>>>): Kept {
    const key = keyOf(work.definition, work.name);
    let quiet = new AbortController();
    let closing: Promise<boolean> | undefined;
    const cancel = new AbortController();

    async function store(reason: "finished" | "failed"): Promise<boolean> {
      for (let attempt = 0; attempt < outside.endAttempts; attempt += 1) {
        if (attempt > 0) {
          await clock.sleep(outside.endRetryMs, cancel.signal).catch(() => {});
        }

        const { live } = work;
        const state = () => live.runs().find(({ number }) => number === run.number)?.state;

        if (
          cancel.signal.aborted ||
          historyOf(live).now !== run.history ||
          state()?.case !== "open"
        ) {
          return false;
        }

        try {
          await run.end(reason);
          const stored = state();

          return (
            historyOf(live).now === run.history &&
            stored?.case === "ended" &&
            stored.reason === reason
          );
        } catch (error) {
          if (isClosing || cancel.signal.aborted || attempt + 1 === outside.endAttempts) {
            if (!cancel.signal.aborted) {
              report(new Error("the end of the run was not confirmed", { cause: error }));
            }

            return false;
          }
        }
      }

      return false;
    }

    async function confirm(why: Why): Promise<boolean> {
      if (why === "stopped" || why === "undone" || why === "restored") {
        return true;
      }

      const ms = why === "closing" || why === "read_only" ? stopMs : outside.endMs;
      const deadline = clock.sleep(ms, cancel.signal).then(() => false);

      try {
        return await Promise.race([store(endOf[why]), deadline]);
      } finally {
        cancel.abort();
      }
    }

    async function end(why: Why): Promise<boolean> {
      quiet.abort();

      if (work.waiting) {
        try {
          const pending = work.waiting();

          if ("count" in pending) {
            work.tally.waiting = pending.count;
          } else if (await within(outside.reviewMs, pending.renewed)) {
            work.tally.waiting = await pending.renewed;
          }
        } catch (error) {
          if (
            !Error.isError(error) ||
            !["busy", "pass_needed", "not_allowed"].includes(error.message)
          ) {
            work.report(new Error("Could not count pending proposals", { cause: error }));
          }
        }
      }

      if (why !== "finished" && work.saving !== undefined) {
        await within(stopMs, work.saving);
      }

      const isSaid = await confirm(why);

      await work.live[Symbol.asyncDispose]();
      await work.saving;
      remember(key, work, why, !isSaid);
      open.delete(key);

      const { saved, unknown } = work.tally;

      const outcome = isSaid
        ? howOf[why]
        : "stopped working, but the end of the run is not confirmed";

      note(
        `${printed(work.agent)} ${outcome}. ${saved} changes saved.${unknown === 0 ? "" : ` Nobody knows the end of ${unknown} more.`}`,
      );

      return isSaid;
    }

    const close = async (why: Why) => {
      if (closing !== undefined && why === "closing" && !(await within(stopMs, closing))) {
        cancel.abort();
      }

      if (closing !== undefined && why === "restored") {
        cancel.abort();
      }

      work.over ??= why;
      work.ending.abort();
      closing ??= end(work.over);

      return closing;
    };

    const wake = () => {
      quiet.abort();
      quiet = new AbortController();
      void waitQuiet(clock, quietMs, quiet.signal).then((over) => over && close("quiet"));
    };

    const look = () => {
      void close(parse(Reason, run.stopped.reason));
    };

    const kept = { work, close, wake };

    open.set(key, kept);
    run.stopped.addEventListener("abort", look, { once: true });

    work.live.subscribe(() => {
      if (historyOf(work.live).now !== run.history) {
        void close("restored");
      }
    });

    if (run.stopped.aborted) {
      look();
    } else {
      wake();
    }

    return kept;
  }

  async function begin(
    definition: AnyCanvas,
    { agent, person, task, afterStop }: Parameters<OutsideRuns["start"]>[1],
    late: AbortSignal,
  ): Promise<Started> {
    const live = await openCanvas(definition, { id: agent, agent: { personId: person } });
    const isLate = () => late.aborted || isClosing;
    let isKept = false;

    try {
      const gaveUp = Promise.withResolvers<false>();

      const giveUp = () => {
        gaveUp.resolve(false);
      };

      late.addEventListener("abort", giveUp, { once: true });

      if (late.aborted) {
        giveUp();
      }

      if (!(await Promise.race([live.loaded.then(() => true), gaveUp.promise]))) {
        return { tag: "late" };
      }

      const { now: history, shown } = historyOf(live);

      if (shown !== history) {
        return { tag: "late" };
      }

      const stopNow = () => lastStop(runsOf(live.runs(), { agent, person }));

      const nameOf = (stop: Stop) =>
        nameStop({ canvas: definition.name, history, agent, person }, stop);

      const stop = stopNow();
      const stopName = stop && nameOf(stop);

      if (stopName !== undefined && afterStop !== stopName && !answered.has(stopName)) {
        return { tag: "stopped", stop: stopName };
      }

      if (isLate()) {
        return { tag: "late" };
      }

      const pending = startRun(live, { name: task });
      const early = await Promise.race([pending, gaveUp.promise]);

      if (early === false && !(await within(stopMs, pending))) {
        return { tag: "late" };
      }

      const run = await pending;

      if (run.wasRestored()) {
        return { tag: "late" };
      }

      const endLate = () => {
        const wasOver = run.wasRestored();

        return within(stopMs, run.end("failed")).catch((error: unknown) => {
          if (wasOver || !run.wasRestored()) {
            report(
              Error.isError(error)
                ? error
                : new Error("the end of the run was not confirmed", { cause: error }),
            );
          }
        });
      };

      const begun = live.runs().find(({ number }) => number === run.number);

      if (
        begun === undefined ||
        run.history !== history ||
        historyOf(live).shown !== history ||
        isLate()
      ) {
        await endLate();

        return { tag: "late" };
      }

      const later = stopNow();

      if (
        later !== undefined &&
        later.position > (stop?.position ?? 0) &&
        later.position < run.number
      ) {
        await endLate();

        return { tag: "stopped", stop: nameOf(later) };
      }

      if (stopName !== undefined) {
        rememberAnswer(stopName);
      }

      isKept = true;

      const { work } = keep(
        {
          ...{
            agent,
            person,
            definition,
            live,
            name: nameRun(history, begun),
            canvas: run.canvas,
          },
          ...{
            nodes: newShortIds(),
            made: new Map(),
            unsure: new Set(),
            tally: { saved: 0, unknown: 0 },
            suggestions: new Map(),
            ending: new AbortController(),
            drop: (id) => live.drop(id).catch(report),
            report,
            saving: undefined,
            sending: false,
            over: undefined,
          },
        },
        run,
      );

      note(`${printed(agent)} started on "${definition.name}": ${printed(task)}`);

      return { tag: "started", work };
    } finally {
      if (!isKept) {
        await live[Symbol.asyncDispose]();
      }
    }
  }

  return {
    start: async (definition, asked) => {
      if (isClosing || open.size + starting.size >= outside.open) {
        return { tag: "too_many" };
      }

      const late = new AbortController();

      const began = begin(definition, asked, late.signal).catch((error: unknown): Started => ({
        tag: "failed",
        message: Error.isError(error) ? error.message : "The canvas did not open.",
      }));

      starting.set(began, late);
      void began.then(() => starting.delete(began));

      if (await within(startMs, began)) {
        return began;
      }

      late.abort();

      return { tag: "late" };
    },
    find: (definition, person, run) => {
      const key = keyOf(definition, run);
      const kept = open.get(key);

      if (kept !== undefined) {
        if (kept.work.person !== person) {
          return undefined;
        }

        const { over } = kept.work;

        if (over !== undefined) {
          return { why: over, tally: currentTally(kept.work) };
        }

        kept.wake();

        return kept.work;
      }

      const over = closed.get(key);

      return over?.person === person ? over : undefined;
    },
    finish: async ({ definition, name }) => {
      const closing = open.get(keyOf(definition, name))?.close("finished");

      return closing !== undefined && (await within(stopMs, closing)) && closing;
    },
    [Symbol.asyncDispose]: async () => {
      isClosing = true;

      for (const late of starting.values()) {
        late.abort();
      }

      await within(stopMs, Promise.all(starting.keys()));
      await Promise.all([...open.values()].map(({ close }) => close("closing")));
    },
  };
}
