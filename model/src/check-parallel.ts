import { CheckerBroken, sourcesOf } from "./check.ts";
import type { Plan, Result } from "./check.ts";
import { Thread } from "./check-thread.ts";
import type { Job, Reply } from "./check-thread.ts";
import { Coverage } from "./coverage.ts";

export interface ParallelResult extends Result {
  /** Threads that broke beside the failure that was found. */
  readonly troubles: ReadonlyArray<string>;
}

const longestEndMs = 30_000;

/**
 * Gives what `check` gives. The first failure is the first one of the plan, not the fastest. Nothing
 * waits for the sequences behind it, because one can take minutes to get shorter. Without a failure,
 * each thread must also end by itself, without an error and in time.
 */
export const checkParallel = async (
  core: string,
  wrong: string | undefined,
  plan: Plan,
  jobs: number,
  endWithinMs = longestEndMs,
): Promise<ParallelResult> => {
  const sources = sourcesOf(plan);
  const job: Job = { core, wrong, steps: plan.steps };
  const replies: Array<Reply | "never ran"> = [];
  const failed = Promise.withResolvers<void>();
  let next = 0;
  let end = sources.length;
  let ready = 0;

  const take = (reply: Reply | "never ran", at: number): void => {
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
        take((await thread.ask(source)) ?? "never ran", at);
      }
    }

    await thread.finish(endWithinMs);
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
  const result = resultOf(replies);
  const troubles = threads.flatMap(({ trouble }) => trouble ?? []);

  if (!result.found && troubles.length > 0) {
    throw new Error(troubles.join("\n"));
  }

  return { ...result, troubles };
};

const resultOf = (replies: ReadonlyArray<Reply | "never ran">): Result => {
  const coverage = new Coverage();
  const passed = { seeds: 0, fixed: 0 };

  for (const reply of replies) {
    if (reply === "never ran") {
      break;
    }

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
