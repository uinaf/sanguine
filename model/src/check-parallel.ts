import { once } from "node:events";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

import { CheckerBroken, sourcesOf } from "./check.ts";
import type { Found, Plan, Result, Source } from "./check.ts";
import { Coverage } from "./coverage.ts";
import type { Totals } from "./coverage.ts";

export interface Job {
  readonly core: string;
  readonly wrong: string | undefined;
  readonly steps: number;
}

export type Reply =
  | { readonly source: Source; readonly broken: string }
  | {
      readonly source: Source;
      readonly broken: null;
      readonly totals: Totals;
      readonly found: Found | null;
    };

const file = join(import.meta.dirname, "check-worker.ts");

/** Gives what `check` gives. The first failure is the first one of the plan, not the fastest. */
export const checkParallel = async (
  core: string,
  wrong: string | undefined,
  plan: Plan,
  jobs: number,
): Promise<Result> => {
  const sources = sourcesOf(plan);
  const job: Job = { core, wrong, steps: plan.steps };
  const replies: Array<Reply> = [];
  let next = 0;
  let end = sources.length;

  const work = async (): Promise<void> => {
    const worker = new Worker(file, { workerData: job });
    const ended = once(worker, "exit");

    while (next < end) {
      const at = next;
      const source = sources[at];
      next += 1;

      if (source) {
        const reply = await ask(worker, ended, source);
        replies[at] = reply;

        if (reply.broken !== null || reply.found) {
          end = Math.min(end, at);
        }
      }
    }

    await worker.terminate();
  };

  await Promise.all(Array.from({ length: Math.min(jobs, sources.length) }, work));

  return resultOf(replies);
};

const ask = async (worker: Worker, ended: Promise<unknown>, source: Source): Promise<Reply> => {
  const answered = once(worker, "message").then(([reply]: ReadonlyArray<Reply>) => reply);
  worker.postMessage(source);

  try {
    const reply = await Promise.race([answered, ended.then(() => null)]);

    return reply ?? { source, broken: "the thread ended without an answer" };
  } catch (error) {
    return { source, broken: error instanceof Error ? error.message : String(error) };
  }
};

const resultOf = (replies: ReadonlyArray<Reply>): Result => {
  const coverage = new Coverage();
  const passed = { seeds: 0, fixed: 0 };

  for (const reply of replies) {
    if (reply.broken !== null) {
      throw new CheckerBroken(reply.source, reply.broken);
    }

    coverage.add(reply.totals);

    if (reply.found) {
      return { coverage, passed, found: reply.found };
    }

    passed[reply.source.tag === "seed" ? "seeds" : "fixed"] += 1;
  }

  return { coverage, passed, found: null };
};
