import { setTimeout as sleep } from "node:timers/promises";

import { printed } from "@sanguine.build/access/inside";
import type { OpenCanvas } from "@sanguine.build/client/canvas";
import { type LiveCanvas, startRun } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";
import type { Sender } from "@sanguine.build/proto/v1";
import { parse, picklist } from "valibot";

import { outside, stopMs } from "../budget.ts";
import { newShortIds, type ShortIds } from "./short-ids.ts";
import { hasWorkedAfter, lastStop, runsOf, type Who } from "./stops.ts";
import { isDoneWithin } from "./within.ts";

export type Why = "stopped" | "undone" | "read_only" | "finished" | "quiet" | "closing";

/** `unknown`: calls that were sent, and nobody knows if they were saved. */
export type Tally = { saved: number; unknown: number };

export type Over = { readonly why: Why; readonly tally: Readonly<Tally> };

/** One open run of an agent of another program. */
export type Work = Who & {
  readonly number: number;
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
  /** Forgets a refused edit, so that it takes no place. It never fails. */
  readonly drop: (id: string) => Promise<void>;
  readonly report: (problem: Error) => void;
  /** The one edit that has no answer yet. */
  saving: Promise<void> | undefined;
  over: Why | undefined;
};

export type Started =
  | { readonly tag: "started"; readonly work: Work }
  | { readonly tag: "stopped"; readonly at: number }
  | { readonly tag: "too_many" | "late" }
  | { readonly tag: "failed"; readonly message: string };

type Parts = {
  readonly openCanvas: (canvas: AnyCanvas, sender: Sender) => Promise<LiveCanvas<AnyCanvas>>;
  readonly note: (line: string) => void;
  readonly report: (problem: Error) => void;
  readonly quietMs?: number;
};

export interface OutsideRuns extends AsyncDisposable {
  readonly start: (
    canvas: AnyCanvas,
    asked: Who & { readonly task: string; readonly afterStop: number | undefined },
  ) => Promise<Started>;
  /** An open run of this person, or how it ended. Each call counts as a sign of life. */
  readonly find: (canvas: AnyCanvas, person: string, run: number) => Work | Over | undefined;
  /** False when the canvas does not say yet that the run has ended. */
  readonly finish: (work: Work) => Promise<boolean>;
}

const Reason = picklist(["stopped", "undone", "read_only"]);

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
};

const keyOf = (canvas: AnyCanvas, ...rest: ReadonlyArray<string | number>): string =>
  JSON.stringify([canvas.name, ...rest]);

/** The runs of agents that work in other programs, and ask for each step. */
export function openOutsideRuns({
  openCanvas,
  note,
  report,
  quietMs = outside.quietMs,
}: Parts): OutsideRuns {
  const open = new Map<string, Kept>();
  const closed = new Map<string, Over & { readonly person: string }>();
  const starting = new Set<Promise<Started>>();
  let isClosing = false;

  function remember(key: string, { person, tally }: Work, why: Why): void {
    const [oldest] = closed.keys();

    if (closed.size >= outside.closed && oldest !== undefined) {
      closed.delete(oldest);
    }

    closed.set(key, { why, tally, person });
  }

  function keep(work: Work, run: Awaited<ReturnType<typeof startRun<AnyCanvas>>>): Kept {
    const key = keyOf(work.definition, work.number);
    let quiet = new AbortController();
    let closing: Promise<boolean> | undefined;

    async function end(why: Why): Promise<boolean> {
      quiet.abort();
      remember(key, work, why);
      open.delete(key);

      if (work.saving !== undefined) {
        await isDoneWithin(stopMs, work.saving);
      }

      const isSaid =
        why === "stopped" ||
        why === "undone" ||
        (await isDoneWithin(stopMs, run.end(endOf[why])).catch(() => false));

      await work.live[Symbol.asyncDispose]();
      await work.saving;

      const { saved, unknown } = work.tally;

      note(
        `${printed(work.agent)} ${howOf[why]}. ${saved} changes saved.${unknown === 0 ? "" : ` Nobody knows the end of ${unknown} more.`}`,
      );

      return isSaid;
    }

    const close = (why: Why) => {
      work.over ??= why;
      closing ??= end(work.over);

      return closing;
    };

    const wake = () => {
      quiet.abort();
      quiet = new AbortController();
      sleep(quietMs, undefined, { signal: quiet.signal, ref: false }).then(
        () => close("quiet"),
        () => {},
      );
    };

    const look = () => {
      void close(parse(Reason, run.stopped.reason));
    };

    const kept = { work, close, wake };

    open.set(key, kept);
    run.stopped.addEventListener("abort", look, { once: true });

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
    isLate: () => boolean,
  ): Promise<Started> {
    const live = await openCanvas(definition, { id: agent, agent: { personId: person } });
    let isKept = false;

    try {
      await live.loaded;

      const mine = () => runsOf(live.runs(), { agent, person });
      const wasOver = (run: number) => closed.has(keyOf(definition, run)) && !isStopped(run);

      const isStopped = (run: number) => {
        const why = closed.get(keyOf(definition, run))?.why;

        return why === "stopped" || why === "undone";
      };

      const stop = lastStop(mine(), wasOver);

      const isKnown = (run: number) =>
        open.has(keyOf(definition, run)) || closed.has(keyOf(definition, run));

      const isAnswered = hasWorkedAfter(mine(), stop, isKnown);

      if (stop > 0 && !isAnswered && afterStop !== stop) {
        return { tag: "stopped", at: stop };
      }

      if (isLate()) {
        return { tag: "late" };
      }

      const run = await startRun(live, { name: task });
      const later = lastStop(mine(), wasOver);

      if (later > stop && later < run.number) {
        await run.end("failed");

        return { tag: "stopped", at: later };
      }

      if (isLate()) {
        await run.end("failed");

        return { tag: "late" };
      }

      isKept = true;

      const { work } = keep(
        {
          ...{ agent, person, definition, live, number: run.number, canvas: run.canvas },
          ...{
            nodes: newShortIds(),
            made: new Map(),
            unsure: new Set(),
            tally: { saved: 0, unknown: 0 },
            drop: (id) => live.drop(id).catch(report),
            report,
            saving: undefined,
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

      let isLate = false;

      const began = begin(definition, asked, () => isLate || isClosing).catch(
        (error: unknown): Started => ({
          tag: "failed",
          message: Error.isError(error) ? error.message : "The canvas did not open.",
        }),
      );

      starting.add(began);
      void began.then(() => starting.delete(began));

      if (await isDoneWithin(outside.startMs, began)) {
        return began;
      }

      isLate = true;

      return { tag: "late" };
    },
    find: (definition, person, number) => {
      const key = keyOf(definition, number);
      const kept = open.get(key);

      if (kept !== undefined) {
        if (kept.work.person !== person) {
          return undefined;
        }

        kept.wake();

        return kept.work;
      }

      const over = closed.get(key);

      return over?.person === person ? over : undefined;
    },
    finish: async ({ definition, number }) =>
      (await open.get(keyOf(definition, number))?.close("finished")) ?? true,
    [Symbol.asyncDispose]: async () => {
      isClosing = true;
      await isDoneWithin(stopMs, Promise.all(starting));
      await Promise.all([...open.values()].map(({ close }) => close("closing")));
    },
  };
}
