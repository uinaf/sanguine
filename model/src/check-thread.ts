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

/** What a thread sends. It says when it starts, so nobody blames a sequence that never ran. */
export type Message = { readonly started: Source } | Reply;

export type Reply =
  | { readonly source: Source; readonly broken: string }
  | {
      readonly source: Source;
      readonly broken: null;
      readonly totals: Totals;
      readonly found: Found | null;
    };

const file = join(import.meta.dirname, "check-worker.ts");

/** A thread from its start to its end. It is good only when it answers everything and ends by itself. */
export class Thread {
  readonly #name: string;
  readonly #worker: Worker;
  readonly #ended = Promise.withResolvers<null>();
  #owes = "its first answer";
  #isBusy = false;
  #isStopped = false;
  #why: string | null = null;
  #take: (reply: Reply) => void = () => {};

  constructor(name: string, job: Job) {
    this.#name = name;
    this.#worker = new Worker(file, { workerData: job });

    this.#worker.on("message", (message: Message) => {
      this.#isBusy = "started" in message;

      if ("started" in message) {
        this.#owes = nameOf(message.started);
      } else {
        this.#owes = "a clean end";
        this.#take(message);
      }
    });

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

  /**
   * The first thing that went wrong, and what the thread still owes. An error can overtake an answer
   * on the way, so this is certain only after the end.
   */
  get trouble(): string | null {
    return this.#why && `${this.#name} failed: ${this.#why}. It still owed: ${this.#owes}`;
  }

  /** Gives null when the thread ended before it started this one. */
  async ask(source: Source): Promise<Reply | null> {
    const answered = new Promise<Reply>((resolve) => {
      this.#take = resolve;
    });

    this.#worker.postMessage(source);
    const reply = await Promise.race([answered, this.#ended.promise]);

    if (reply) {
      return reply;
    }

    this.#fail("it ended too early");

    return this.#isBusy ? { source, broken: this.trouble ?? "" } : null;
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
    if (!this.#isStopped && (code !== 0 || this.#isBusy)) {
      this.#fail(`it ended with code ${code}`);
    }

    this.#ended.resolve(null);
  }

  #fail(why: string): void {
    this.#why ??= why;
  }
}
