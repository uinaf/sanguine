import { Worker } from "node:worker_threads";

import { version } from "@sanguine.build/core/inside";
import { instance, is, literal, object, picklist, string } from "valibot";

import { threadLimits } from "./budget.ts";
import { type AwayCore, Lost } from "./lost.ts";

const Failed = object({ why: picklist(["trap", "memory", "gone"]), message: string() });

const OutOfHeap = object({ code: literal("ERR_WORKER_OUT_OF_MEMORY") });

/**
 * A core in a thread with a memory of its own. Whatever happens to it, the server goes on, and it can
 * always stop. After a `Lost` it gives no more answers.
 */
export function openThread(module: WebAssembly.Module, limits = threadLimits): AwayCore {
  const { coreBytes, heapMiB, answerMs } = limits;

  const worker = new Worker(new URL(import.meta.resolve("@sanguine.build/checker/worker")), {
    workerData: { module, coreBytes },
    resourceLimits: { maxOldGenerationSizeMb: heapMiB },
  });

  let lost: Lost | undefined;
  let waiting: PromiseWithResolvers<Uint8Array> | undefined;

  const lose = (why: Lost["why"], message: string, cause?: unknown): void => {
    lost ??= new Lost(why, message, { cause });
    waiting?.reject(lost);
    waiting = undefined;
  };

  worker.on("message", (message) => {
    if (is(instance(Uint8Array), message)) {
      waiting?.resolve(message);
      waiting = undefined;
    } else if (is(Failed, message)) {
      lose(message.why, message.message);
    } else {
      lose("gone", "the thread of the check said something unknown");
    }
  });
  worker.on("error", (error) => {
    lose(is(OutOfHeap, error) ? "memory" : "gone", "the thread of the check failed", error);
  });
  worker.on("exit", () => {
    lose("gone", "the thread of the check has ended");
  });
  worker.unref();

  const end = async (): Promise<void> => {
    await worker.terminate();
  };

  return {
    version,
    step: async (input) => {
      if (lost !== undefined) {
        throw lost;
      }

      const answer = Promise.withResolvers<Uint8Array>();

      const late = setTimeout(() => {
        lose("silence", `the thread of the check gave no answer for ${answerMs} ms`);
        void end();
      }, answerMs);

      late.unref();
      waiting = answer;
      worker.postMessage(input);

      try {
        return await answer.promise;
      } finally {
        clearTimeout(late);
      }
    },
    [Symbol.asyncDispose]: end,
  };
}
