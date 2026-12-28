import { availableParallelism } from "node:os";

import { CheckerBroken, sourcesOf } from "./check.ts";
import type { Found, Plan, Result } from "./check.ts";
import { Thread } from "./check-thread.ts";
import type { Job, Reply } from "./check-thread.ts";
import { Coverage } from "./coverage.ts";

export interface ParallelResult extends Result {
  /** What broke beside the failure that was found. */
  readonly troubles: ReadonlyArray<string>;
}

const longestWaitMs = 30_000;

/**
 * Gives what `check` gives. The first failure is the first one of the plan, not the fastest. Nothing
 * waits for the sequences behind it, because one can take minutes to get shorter. Without a failure,
 * each thread must also end by itself, without an error and in time.
 */
export const checkParallel = async (
  core: string,
  plan: Plan,
  jobs = Math.min(4, availableParallelism()),
  waitMs = longestWaitMs,
): Promise<ParallelResult> => {
  const sources = sourcesOf(plan);
  const job: Job = { core, steps: plan.steps };
  const replies: Array<Slot> = [];
  const failed = Promise.withResolvers<void>();
  let next = 0;
  let end = sources.length;
  let ready = 0;

  const take = (reply: Slot, at: number): void => {
    replies[at] = reply;

    if (reply === "never ran" || reply.broken !== null || reply.found) {
      end = Math.min(end, at);
    }

    while (replies[ready]) {
      ready += 1;
    }

    if (ready > end) {
      failed.resolve();
    }
  };

  const work = async (thread: Thread): Promise<void> => {
    while (next < end) {
      const at = next;
      const source = sources[at];
      next += 1;

      if (source) {
        take((await thread.ask(source, waitMs)) ?? "never ran", at);
      }
    }

    await thread.finish(waitMs);
  };

  const threads: Array<Thread> = [];
  let working: Promise<unknown> = Promise.resolve();

  try {
    while (threads.length < Math.min(jobs, sources.length)) {
      threads.push(new Thread(`thread ${threads.length + 1}`, job));
    }

    working = Promise.all(threads.map(work));
    await Promise.race([failed.promise, working]);
  } finally {
    await Promise.all(threads.map((thread) => thread.stop()));
  }

  await working;
  const broken = replies.filter(isBroken);
  const ofThreads = threads.flatMap(({ trouble }) => trouble ?? []);
  const troubles = [...new Set([...broken.map((reply) => reply.broken), ...ofThreads])];
  const found = replies.map(foundIn).find((one) => one !== null) ?? null;

  if (!found && troubles.length > 0) {
    const all = troubles.join("\n");
    throw broken[0] ? new CheckerBroken(broken[0].source, all) : new Error(all);
  }

  return { ...countOf(replies), found, troubles };
};

type Slot = Reply | "never ran";

const isBroken = (reply: Slot): reply is Extract<Reply, { broken: string }> =>
  reply !== "never ran" && reply.broken !== null;

const foundIn = (reply: Slot): Found | null =>
  reply === "never ran" || reply.broken !== null ? null : reply.found;

const countOf = (replies: ReadonlyArray<Slot>): Pick<Result, "coverage" | "passed"> => {
  const coverage = new Coverage();
  const passed = { seeds: 0, fixed: 0 };

  for (const reply of replies) {
    if (reply === "never ran" || reply.broken !== null) {
      break;
    }

    coverage.add(reply.totals);

    if (reply.found) {
      break;
    }

    passed[reply.source.tag === "seed" ? "seeds" : "fixed"] += 1;
  }

  return { coverage, passed };
};
