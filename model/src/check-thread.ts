import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Worker } from "node:worker_threads";

import { nameOf } from "./check.ts";
import type { Found, Source } from "./check.ts";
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
const cleanEnd = "a clean end";

/** A thread from its start to its end. It is good only when it answers everything and ends by itself. */
export class Thread {
  readonly #name: string;
  readonly #worker: Worker;
  readonly #ended = Promise.withResolvers<null>();
  #owes = cleanEnd;
  #isStopped = false;
  #trouble: string | null = null;

  constructor(name: string, job: Job) {
    this.#name = name;
    this.#worker = new Worker(file, { workerData: job });

    this.#worker.on("error", (error) => {
      this.#fail(error instanceof Error ? error.message : String(error));
    });

    this.#worker.on("messageerror", (error) => {
      this.#fail(`its answer cannot be read: ${error.message}`);
      this.#ended.resolve(null);
    });

    this.#worker.on("exit", (code) => {
      this.#hasEnded(code);
    });
  }

  /** The first thing that went wrong, and what the thread still owed then. */
  get trouble(): string | null {
    return this.#trouble;
  }

  async ask(source: Source): Promise<Reply> {
    this.#owes = nameOf(source);

    const answered = new Promise<Reply>((resolve) => {
      this.#worker.once("message", resolve);
    });

    this.#worker.postMessage(source);
    const reply = await Promise.race([answered, this.#ended.promise]);

    if (!reply) {
      this.#fail("it had ended before");

      return { source, broken: this.#trouble ?? "" };
    }

    this.#owes = cleanEnd;

    return reply;
  }

  /** Lets the thread end by itself. */
  async finish(withinMs: number): Promise<void> {
    const waiting = new AbortController();
    this.#worker.postMessage(null);

    const tooLate = sleep(withinMs, "too late", { signal: waiting.signal }).catch(() => null);

    if ((await Promise.race([this.#ended.promise, tooLate])) === "too late") {
      this.#fail(`it did not end within ${withinMs} ms`);
    }

    waiting.abort();
  }

  /** Ends the thread from outside. The code of this end says nothing, but an error still counts. */
  async stop(): Promise<void> {
    this.#isStopped = true;
    await this.#worker.terminate();
  }

  #hasEnded(code: number): void {
    if (!this.#isStopped && (code !== 0 || this.#owes !== cleanEnd)) {
      this.#fail(`it ended with code ${code}`);
    }

    this.#ended.resolve(null);
  }

  #fail(why: string): void {
    this.#trouble ??= `${this.#name} failed: ${why}. It still owed: ${this.#owes}`;
  }
}
